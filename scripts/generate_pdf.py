"""Generate the EnterpriseX submission PDF from evidence in the repository."""
from pathlib import Path
import re

from fpdf import FPDF


ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
SCREENSHOTS = DOCS / "screenshots"
TARGET = DOCS / "EnterpriseX_Submission_Priyanshu_Dangi.pdf"
REPOSITORY = "https://github.com/priyanshudangi011/enterprisex"
PUBLIC_ORIGIN = "https://enterprisex-project-08.onrender.com"

SHOTS = [
    ("01_landing.png", "EnterpriseX landing page"),
    ("02_procurement.png", "Procurement officer workspace"),
    ("03_warehouse.png", "Warehouse operator workspace"),
    ("04_sales.png", "Sales user workspace"),
    ("05_finance.png", "Finance officer workspace"),
    ("06_manager.png", "Department manager workspace"),
    ("07_admin.png", "ERP administrator workspace"),
    ("08_ai_assistant.png", "Grounded assistant with deterministic provider"),
    ("09_mobile.png", "Mobile manager workspace"),
]


def printable(value: str) -> str:
    value = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", value)
    value = value.replace("₹", "INR ").replace("–", "-").replace("—", "-")
    return value.replace("`", "").encode("latin-1", "replace").decode("latin-1")


class Report(FPDF):
    def header(self) -> None:
        if self.page_no() == 1:
            return
        self.set_fill_color(12, 21, 38)
        self.rect(0, 0, self.w, 14, "F")
        self.set_xy(14, 4)
        self.set_font("Helvetica", "B", 9)
        self.set_text_color(45, 212, 191)
        self.cell(0, 6, "ENTERPRISEX   /   PROJECT 08")
        self.set_y(19)

    def footer(self) -> None:
        if self.page_no() == 1:
            return
        self.set_y(-12)
        self.set_font("Helvetica", "", 8)
        self.set_text_color(82, 101, 126)
        self.cell(0, 7, f"Priyanshu Dangi   /   Orion LMS                                    {self.page_no()}", align="R")

    def section_title(self, text: str) -> None:
        self.set_font("Helvetica", "B", 19)
        self.set_text_color(14, 95, 99)
        self.multi_cell(0, 9, printable(text), new_x="LMARGIN", new_y="NEXT")
        self.ln(3)

    def paragraph(self, text: str, *, size: float = 10, bold: bool = False) -> None:
        self.set_font("Helvetica", "B" if bold else "", size)
        self.set_text_color(28, 44, 65)
        self.multi_cell(0, 4.8, printable(text), new_x="LMARGIN", new_y="NEXT")
        self.ln(2)


def assessment_rows() -> list[list[str]]:
    report = (ROOT / "SUBMISSION_TRACEABILITY_REPORT.md").read_text(encoding="utf-8")
    return [line.strip("|").split(" | ", maxsplit=3) for line in report.splitlines()
            if re.match(r"\| \d{2} \|", line)]


def prose_sections(filename: str) -> list[str]:
    source = (ROOT / filename).read_text(encoding="utf-8")
    return [line for line in source.splitlines()[1:] if line.strip() and not line.startswith("|")]


def build() -> None:
    pdf = Report()
    pdf.set_margins(14, 19, 14)
    pdf.set_auto_page_break(True, 16)
    pdf.set_title("EnterpriseX Project 08 | Submission and Verification")
    pdf.set_author("Priyanshu Dangi")
    pdf.add_page()
    pdf.set_fill_color(12, 21, 38)
    pdf.rect(0, 0, pdf.w, pdf.h, "F")
    pdf.set_fill_color(20, 184, 166)
    pdf.rect(0, 0, 7, pdf.h, "F")
    pdf.set_xy(23, 65)
    pdf.set_font("Helvetica", "B", 12)
    pdf.set_text_color(45, 212, 191)
    pdf.cell(0, 8, "ORION LMS   /   PROJECT 08", new_x="LMARGIN", new_y="NEXT")
    pdf.set_xy(23, 81)
    pdf.set_font("Helvetica", "B", 40)
    pdf.set_text_color(245, 250, 255)
    pdf.cell(0, 17, "EnterpriseX", new_x="LMARGIN", new_y="NEXT")
    pdf.set_xy(23, 105)
    pdf.set_font("Helvetica", "", 17)
    pdf.multi_cell(161, 8, "Integrated Finance, Procurement,\nInventory & Sales ERP")
    pdf.set_xy(23, 153)
    pdf.set_font("Helvetica", "", 12)
    pdf.multi_cell(164, 8, "Priyanshu Dangi\nSubmission and verification record\n19 December 2026")
    pdf.set_xy(23, 218)
    pdf.set_font("Helvetica", "", 10)
    pdf.set_text_color(45, 212, 191)
    pdf.cell(0, 7, "GitHub source and draft governance review", link=f"{REPOSITORY}/pull/1")
    pdf.set_xy(23, 226)
    pdf.cell(0, 7, "Open the public EnterpriseX demo", link=PUBLIC_ORIGIN)
    pdf.set_xy(23, 238)
    pdf.set_text_color(205, 215, 231)
    pdf.cell(0, 7, "Educational implementation with synthetic data and sandbox payments.")

    pdf.add_page()
    pdf.section_title("Architecture and verification")
    pdf.paragraph("Next.js App Router serves six role dashboards. Express owns business state transitions and journals. Two FastAPI processes provide Decimal finance and business intelligence. PostgreSQL is the system of record and stores retryable outbox events.")
    for line in prose_sections("TEST_RESULTS.md"):
        if line.startswith("## "):
            pdf.paragraph(line[3:], bold=True, size=11)
        else:
            pdf.paragraph(line.removeprefix("- "), size=9.5)

    pdf.add_page()
    pdf.section_title("Public deployment and evidence")
    for name, path in [
        ("Frontend and read-only evaluator", "/"),
        ("Express API readiness", "/api/v1/ready"),
        ("Swagger UI", "/api/docs/index.html"),
        ("Finance FastAPI", "/services/finance/health"),
        ("Business intelligence FastAPI", "/services/bi/health"),
    ]:
        url = f"{PUBLIC_ORIGIN}{path}"
        pdf.paragraph(name, bold=True)
        pdf.set_font("Helvetica", "", 9)
        pdf.set_text_color(14, 95, 99)
        pdf.cell(0, 5, url, link=url, new_x="LMARGIN", new_y="NEXT")
        pdf.ln(2)
    pdf.paragraph("Hosting cost: INR 0. EnterpriseX uses one Render Free compute instance and a separate Neon Free PostgreSQL database with TLS. Existing Redis free slots were occupied, so PostgreSQL handles the durable outbox. Free compute can sleep and shares workspace quotas.")
    pdf.paragraph("Independent review remains open. The protected main branch requires an approving review and passing hosted checks.", bold=True)

    rows = assessment_rows()
    if len(rows) != 15:
        raise ValueError("The evidence report must contain all 15 handbook assessments")
    for offset in range(0, len(rows), 6):
        pdf.add_page()
        pdf.section_title(f"Handbook assessments {offset + 1:02d}-{min(offset + 6, len(rows)):02d}")
        for code, name, status, details in rows[offset:offset + 6]:
            pdf.paragraph(f"{code.strip()}  {name.strip()}  /  {status.strip()}", size=11, bold=True)
            pdf.paragraph(details.strip(), size=9.5)

    for offset in range(0, len(SHOTS), 2):
        pdf.add_page()
        pdf.section_title("Playwright screenshots")
        for index, (filename, label) in enumerate(SHOTS[offset:offset + 2]):
            y = 36 + index * 116
            pdf.set_xy(14, y)
            pdf.paragraph(label, bold=True)
            image = SCREENSHOTS / filename
            if filename == "09_mobile.png":
                pdf.image(str(image), x=78, y=y + 9, h=122)
            else:
                pdf.image(str(image), x=20, y=y + 9, w=158)
    pdf.output(TARGET)


if __name__ == "__main__":
    build()
