"""Incrusta íconos, logos y datos demo en las vistas HTML (se puede repetir).

Uso (desde la carpeta del proyecto):  python herramientas/ensamblar.py
Lee los recursos de herramientas/recursos y reescribe apps-script/*.html.
"""
import json, re, sys, pathlib

SP = pathlib.Path(__file__).parent / 'recursos'
DIR = pathlib.Path(__file__).parent.parent / 'apps-script'
ICONOS = json.load(open(SP / 'icons.json', encoding='utf-8'))
DEMO = (SP / 'demo-compact.json').read_text(encoding='utf-8')

logo_full = (SP / 'logo_full.svg').read_text(encoding='utf-8').replace('<svg ', '<svg class="logo-full" data-logo="full" ', 1)
logo_marca = (SP / 'logo_mark.svg').read_text(encoding='utf-8').replace('<svg ', '<svg class="logo-marca" data-logo="marca" ', 1)
for s in (logo_full, logo_marca):
    assert "'" not in s and '\n' not in s

def ensamblar(nombre, demo=None):
    p = DIR / nombre
    html = p.read_text(encoding='utf-8')
    # logos (reversible)
    html = re.sub(r'<svg class="logo-full" data-logo="full".*?</svg>', '<!--@LOGO_FULL-->', html, flags=re.S)
    html = re.sub(r'<svg class="logo-marca" data-logo="marca".*?</svg>', '<!--@LOGO_MARCA-->', html, flags=re.S)
    # íconos usados: toda cadena entre comillas que sea nombre de ícono
    sin_iconos = re.sub(r'/\*@ICONOS\*/\{[^\n]*?\}(?=;)', '/*@ICONOS*/{}', html)
    usados = sorted({m for m in re.findall(r"['\"]([a-z0-9-]+)['\"]", sin_iconos) if m in ICONOS})
    subset = {k: ICONOS[k] for k in usados}
    html = sin_iconos.replace('/*@ICONOS*/{}', '/*@ICONOS*/' + json.dumps(subset, ensure_ascii=False, separators=(',', ':')), 1)
    if demo is not None:
        html = re.sub(r'/\*@DEMO\*/(null|\{[^\n]*?\})(?=;)', lambda m: '/*@DEMO*/' + demo, html, count=1)
    html = html.replace('<!--@LOGO_FULL-->', logo_full).replace('<!--@LOGO_MARCA-->', logo_marca)
    # Apps Script evalúa <? ?>: solo debe existir el scriptlet de configuración.
    otros = [m.start() for m in re.finditer(r'<\?', html)]
    assert len(otros) <= 1, f'{nombre}: hay {len(otros)} "<?" (solo se permite el de configuración)'
    p.write_text(html, encoding='utf-8')
    print(f'{nombre}: {len(usados)} íconos, {len(html)//1024} KB')

if __name__ == '__main__':
    for n in sys.argv[1:] or ['AdminPortal.html', 'PlantaSCADA.html', 'ClientePortal.html']:
        if (DIR / n).exists():
            demo = {'AdminPortal.html': DEMO, 'ClientePortal.html': (SP / 'demo-cliente.json').read_text(encoding='utf-8')}.get(n)
            ensamblar(n, demo)
