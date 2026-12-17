"""Synthetic document fixtures for actual PDF/OCR tests; never supplier price evidence."""
import sys
from pathlib import Path
from reportlab.pdfgen import canvas
from PIL import Image, ImageDraw, ImageFont

out = Path(sys.argv[1] if len(sys.argv) > 1 else 'work/nabavka-qa')
out.mkdir(parents=True, exist_ok=True)
positions = [40, 280, 520, 620]
header = ['Botanical name', 'Specifications', 'Unit', 'Unit price (EUR)']
row = ['Quercus testensis', 'Height: 100 cm', 'pcs', '12.50']
c = canvas.Canvas(str(out/'offer-text.pdf'), pagesize=(842,595), invariant=1)
for page in range(2):
    c.setFont('Helvetica', 12)
    for x, text in zip(positions, header): c.drawString(x,530,text)
    for x, text in zip(positions, row): c.drawString(x,490,text)
    c.setFont('Helvetica',9)
    c.drawString(40,450,'SYNTHETIC QA DOCUMENT - NOT A SUPPLIER OFFER')
    c.showPage()
c.save()
font_path = next(p for p in [Path('C:/Windows/Fonts/arial.ttf'),Path('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')] if p.exists())
font = ImageFont.truetype(str(font_path),36)
im=Image.new('RGB',(2526,1785),'white')
d=ImageDraw.Draw(im)
for x,text in zip(positions,header): d.text((x*3,170),text,font=font,fill='black')
for x,text in zip(positions,row): d.text((x*3,300),text,font=font,fill='black')
im.save(out/'offer-scan.pdf','PDF',resolution=216)
print('Created text and scanned synthetic PDF documents in',out)
