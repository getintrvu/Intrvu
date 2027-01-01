"""ATS-friendliness checks on the PDF itself (spec v4, appendix C).

The extracted text cannot show how a resume is laid out, so this looks at where text sits on the
page and at the embedded images. Every function is defensive: a PDF we cannot analyze produces an
empty report, never an error, so layout checking can never block an analysis.
"""
import io
import logging
import re
from dataclasses import dataclass, field

from pypdf import PdfReader

logger = logging.getLogger(__name__)

# A resume with this many separate "blocks side by side" lines is treated as multi-column / tabular.
MIN_SIDE_BY_SIDE_LINES = 6
MIN_BLOCK_CHARS = 15  # shorter right-hand text is a right-aligned date, not a column
MAX_DATE_LABEL_CHARS = 30  # a link or location may sit in front of the date ("GitHub Mar-Apr 2026")
MAX_IMAGES_BEFORE_EXCESSIVE = 3

_MONTH = (
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|"
    r"sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?"
)
_YEAR = r"(?:19|20)\d{2}"
_MONTH_YEAR = rf"(?:{_MONTH}[\s,]*|\d{{1,2}}[/.]){_YEAR}"
# A month alone, or nothing, can end a range: a long date may wrap ("September 2024 - June" / "2025").
_RANGE_END = rf"(?:{_MONTH_YEAR}|{_YEAR}|{_MONTH}|present|current|now|ongoing|today)"
# A date range or a month + year at the end of a block. A bare year is not enough: "RAG course, 2024"
# is ordinary column content. No word boundary in front, because PDF extraction can glue the date to
# the text before it ("GitHubOct-Dec 2025").
_TRAILING_DATE = re.compile(
    rf"(?:(?:{_MONTH_YEAR}|{_YEAR}|{_MONTH})\s*(?:[-\u2010-\u2015\u2212]+|to|until)\s*{_RANGE_END}?|{_MONTH_YEAR})\s*\)?$",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class LayoutIssue:
    issue: str
    detail: str


@dataclass
class LayoutReport:
    issues: list[LayoutIssue] = field(default_factory=list)
    image_count: int = 0
    side_by_side_lines: int = 0


def _is_right_aligned_date(block: str) -> bool:
    """True for "Jun 2026 - Present", also with a short label in front ("GitHub Mar-Apr 2026")."""
    match = _TRAILING_DATE.search(block)
    return match is not None and match.start() <= MAX_DATE_LABEL_CHARS


def _side_by_side_lines(layout_text: str) -> int:
    """Lines where two substantial blocks of text sit next to each other (columns or tables).

    pypdf's layout mode keeps horizontal spacing, so a column gap is a run of spaces. A short block
    or a right-aligned date on the right is not a column, so it does not count.
    """
    lines = [line.rstrip() for line in layout_text.splitlines() if line.strip()]
    if not lines:
        return 0
    width = max(len(line) for line in lines)
    if width < 40:
        return 0

    count = 0
    for line in lines:
        # blocks of text separated by 4+ spaces: (start column, text)
        blocks = [(m.start(), m.group()) for m in re.finditer(r"\S.*?(?=\s{4,}|\s*$)", line)]
        if len(blocks) < 2:
            continue
        left_ok = len(blocks[0][1]) >= 6 and blocks[0][0] < 0.3 * width
        right_ok = any(
            len(text) >= MIN_BLOCK_CHARS and start > 0.33 * width and not _is_right_aligned_date(text)
            for start, text in blocks[1:]
        )
        if left_ok and right_ok:
            count += 1
    return count


def _count_images(page) -> int:
    """Embedded raster images on a page (cheap: does not decode them)."""
    try:
        xobjects = page["/Resources"]["/XObject"].get_object()
    except (KeyError, AttributeError, TypeError):
        return 0
    return sum(1 for ref in xobjects.values() if ref.get_object().get("/Subtype") == "/Image")


def analyze_reader(reader: PdfReader, max_pages: int = 10) -> LayoutReport:
    report = LayoutReport()
    try:
        for page in reader.pages[:max_pages]:
            try:
                report.side_by_side_lines += _side_by_side_lines(page.extract_text(extraction_mode="layout") or "")
            except Exception:
                logger.info("Layout check skipped for a page")
            try:
                report.image_count += _count_images(page)
            except Exception:
                pass
    except Exception:
        logger.info("Layout check skipped: PDF could not be analyzed")
        return LayoutReport()

    if report.side_by_side_lines >= MIN_SIDE_BY_SIDE_LINES:
        report.issues.append(
            LayoutIssue(
                "Multi-column or table layout",
                "Text sits side by side in columns or tables, which many applicant tracking systems read out of order. "
                "Use a single column.",
            )
        )
    if report.image_count >= MAX_IMAGES_BEFORE_EXCESSIVE:
        report.issues.append(
            LayoutIssue(
                "Many images or icons",
                f"The PDF contains {report.image_count} embedded images. Text inside images cannot be read by most "
                "applicant tracking systems; keep graphics minimal.",
            )
        )
    return report


def analyze_layout(data: bytes, max_pages: int = 10) -> LayoutReport:
    try:
        reader = PdfReader(io.BytesIO(data))
    except Exception:
        logger.info("Layout check skipped: PDF could not be analyzed")
        return LayoutReport()
    return analyze_reader(reader, max_pages)


# Section headings applicant tracking systems recognise. Anything else is "non-standard".
_STANDARD_HEADINGS = (
    "summary|professional summary|executive summary|career summary|profile|professional profile|about|about me|"
    "objective|career objective|experience|work experience|professional experience|relevant experience|"
    "employment|employment experience|employment history|additional experience|work history|career history|education|academic background|education and training|"
    "skills|technical skills|key skills|core skills|core competencies|skills and tools|skills and interests|"
    "projects|personal projects|selected projects|certifications|certificates|licenses|licenses and certifications|"
    "awards|honors|honours|achievements|awards and achievements|awards and recognition|achievements and recognition|accomplishments|publications|research|"
    "volunteering|volunteer experience|volunteer work|languages|interests|hobbies|references|contact|contact information|"
    "personal information|personal details|links|courses|training|leadership|activities|additional activities|extracurricular activities|"
    "additional information"
)
_STANDARD = {h for h in _STANDARD_HEADINGS.split("|")}


def _normalize_heading(text: str) -> str:
    cleaned = "".join(ch.lower() if ch.isalnum() else " " for ch in text.replace("&", " and "))
    return " ".join(cleaned.split())


def nonstandard_headings(headings: list[str]) -> list[str]:
    """Section headings (as found in the resume) that an ATS may not recognise."""
    seen: set[str] = set()
    result: list[str] = []
    for heading in headings:
        key = _normalize_heading(heading)
        if key and key not in _STANDARD and key not in seen:
            seen.add(key)
            result.append(heading.strip())
    return result
