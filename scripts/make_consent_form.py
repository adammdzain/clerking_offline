"""Builds assets/per_persetujuan_darah.pdf, the blank blood transfusion consent form (PDN 1/2005).
Run on a Mac (uses its Arial): uv run --no-project --with reportlab python scripts/make_consent_form.py
If the Jantina row moves, copy the strike height printed here into GENDER_WORDS in assets/js/25-form-consent.js."""
import os
from reportlab.lib.colors import black, Color
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "per_persetujuan_darah.pdf")
F = "/System/Library/Fonts/Supplemental/Arial"
pdfmetrics.registerFont(TTFont("A", F + ".ttf"))
pdfmetrics.registerFont(TTFont("AB", F + " Bold.ttf"))

W, H = A4
L, R = 20 * mm, W - 20 * mm
MID = 122 * mm
CLEAR = Color(1, 1, 1, alpha=0)
c = canvas.Canvas(OUT, pagesize=A4, invariant=1)
c.setTitle("Borang Persetujuan Pemindahan Darah atau Komponen Darah")
c.setSubject("PDN 1/2005")
body = ParagraphStyle("b", fontName="A", fontSize=10.5, leading=15)


def text(x, y, s, font="A", size=10.5):
    c.setFont(font, size)
    c.drawString(x, y, s)
    return x + pdfmetrics.stringWidth(s, font, size)


def field(x0, x1, y, name, tip):
    """Ruled line at y with a fillable box sitting on it."""
    c.setLineWidth(0.5)
    c.line(x0, y - 2, x1, y - 2)
    c.acroForm.textfield(name=name, tooltip=tip, x=x0, y=y - 3.5, width=x1 - x0, height=16,
                         fontName="Helvetica", fontSize=10, borderWidth=0,
                         fillColor=CLEAR, borderColor=CLEAR, textColor=black, forceBorder=False)


def row(x, x1, y, label, name, tip=None, at=None):
    end = text(x, y, label)
    field(at or end + 5, x1, y, name, tip or label.rstrip(":"))


def para(y, s):
    p = Paragraph(s, body)
    _, h = p.wrap(R - L, H)
    p.drawOn(c, L, y - h)
    return y - h


def sign(x, x1, y):
    c.setLineWidth(0.7)
    c.setDash(1, 2)
    c.line(x, y, x1, y)
    c.setDash()


y = H - 18 * mm
c.setFont("A", 10)
c.drawRightString(R, y, "PDN 1/2005")
y -= 10 * mm
c.setFont("AB", 13)
c.drawCentredString(W / 2, y, "BORANG PERSETUJUAN PEMINDAHAN DARAH ATAU KOMPONEN DARAH")

P = 8.2 * mm
at, at2, gap = L + 36 * mm, MID + 17 * mm, MID - 6 * mm
y -= 11 * mm
row(150 * mm, R, y, "Tarikh:", "tarikh", at=164 * mm)
y -= P
row(L, 146 * mm, y, "Nama Pesakit:", "nama_pesakit", at=at)
row(150 * mm, R, y, "Umur:", "umur", at=164 * mm)
y -= P
row(L, gap, y, "No. Kad Pengenalan:", "kp_pesakit", "No. Kad Pengenalan pesakit", at=at)
JANTINA = y
text(MID, y, "Jantina:")
text(at2, y, "Lelaki / Perempuan*")
y -= P
row(L, R, y, "Alamat:", "alamat_1", "Alamat (baris 1)", at=at)
y -= P
field(at, R, y, "alamat_2", "Alamat (baris 2)")
y -= P + 1.5 * mm
row(L, R, y, "Pengamal Perubatan Yang Merawat:  Dr.", "nama_doktor", "Nama Pengamal Perubatan yang merawat")
y -= P
row(L, gap, y, "No. Kad Pengenalan:", "kp_doktor", "No. Kad Pengenalan Pengamal Perubatan", at=at)

y = para(y - 6 * mm, "Saya, seperti nama tersebut di atas / ibu bapa / penjaga / suami / isteri / saudara kepada "
    "pesakit seperti nama di atas*, telah dimaklumkan bahawa pesakit memerlukan pemindahan darah atau "
    "komponen darah. Pengamal Perubatan yang merawat telah memberi penjelasan kepada saya tentang risiko "
    "dan kebaikan pemindahan darah dan saya berpuas hati dengan semua jawapan yang diberikan kepada "
    "soalan-soalan yang saya kemukakan. Saya faham dan sedar, meskipun darah atau komponen darah itu telah "
    "menjalani ujian saringan untuk HIV, Hepatitis B, Hepatitis C dan Siflis, namun risiko jangkitan "
    "penyakit menerusi pemindahan darah masih boleh berlaku. Saya juga faham dan sedar bahawa komplikasi "
    "pemindahan darah yang lain yang tidak dapat dielakkan juga mungkin berlaku.")
y = para(y - 3 * mm, "Saya benar-benar faham kenyataan di atas dan saya bersetuju untuk menerima "
    "pemindahan darah atau komponen darah.")

y -= 17 * mm
sign(L, L + 78 * mm, y)
sign(MID - 8 * mm, R, y)
y -= 13
text(L, y, "Tanda tangan pesakit / ibu bapa / penjaga /")
text(MID - 8 * mm, y, "Tanda tangan Pengamal")
y -= 14
text(L, y, "suami / isteri / saudara terdekat*")
text(MID - 8 * mm, y, "Perubatan yang merawat")
y -= P
text(L, y, "Nama ibu bapa / penjaga / suami / isteri / saudara terdekat**:")
y -= 7 * mm
field(L, R, y, "nama_waris", "Nama ibu bapa / penjaga / suami / isteri / saudara terdekat")
y -= P
row(L, gap, y, "No. Kad Pengenalan:", "kp_waris", "No. Kad Pengenalan waris", at=at)

y = para(y - 6 * mm, "Saya memperakui makluman di atas telah diterangkan kepada pesakit / ibu bapa / penjaga / "
    "suami / isteri / saudara terdekat yang tanda tangannya tertera di atas.")
y = para(y - 3 * mm, "Pada hemah saya penama yang dirujuk telah memahami kandungan borang ini dan telah "
    "bersetuju untuk menerima pemindahan darah atau komponen darah secara sukarela.")

y -= 16 * mm
sign(L, L + 78 * mm, y)
y -= 13
text(L, y, "Tanda tangan saksi")
y -= P
row(L, R, y, "Nama saksi:", "nama_saksi", at=L + 47 * mm)
y -= P
row(L, gap, y, "No. Kad Pengenalan saksi:", "kp_saksi", at=L + 47 * mm)
y -= 9 * mm
text(L, y, "*", size=9); text(L + 5 * mm, y, "potong yang tidak berkaitan", size=9)
y -= 12
text(L, y, "**", size=9); text(L + 5 * mm, y, "jika perlu", size=9)
assert y > 12 * mm, f"overflows page: {y / mm:.1f}mm"
print(f"bottom margin {y / mm:.1f}mm")
print(f"GENDER_WORDS y: {JANTINA + 3.3:.1f}")
c.save()
