"""Genera firebase/public y firebase/firebase.json para publicar en Firebase Hosting.

Uso (desde la carpeta del proyecto):
    python herramientas/firebase.py https://script.google.com/macros/s/TU_DESPLIEGUE/exec
    cd firebase && firebase deploy --only hosting --project TU_PROYECTO

Las páginas publicadas en Firebase no tienen google.script.run: reciben en su
configuración la URL /exec de Apps Script y le hablan por POST (doPost en Api.gs).

La política de seguridad (CSP) se arma aquí: el navegador solo ejecuta los
scripts cuya huella SHA-256 está en la lista, así un script inyectado no corre.
"""
import base64, hashlib, json, pathlib, re, shutil, sys

RAIZ = pathlib.Path(__file__).resolve().parent.parent
SRC = RAIZ / 'apps-script'
DST = RAIZ / 'firebase' / 'public'
URLS = {'cliente': '/', 'admin': '/personal', 'scada': '/planta'}
PAGINAS = [
    ('ClientePortal.html', 'index.html', 'cliente'),
    ('AdminPortal.html', 'personal.html', 'admin'),
    ('PlantaSCADA.html', 'planta.html', 'scada'),
]

if len(sys.argv) != 2 or not re.fullmatch(r'https://script\.google\.com/macros/s/[\w-]+/exec', sys.argv[1]):
    sys.exit(__doc__)
API = sys.argv[1]

if DST.exists():
    shutil.rmtree(DST)
DST.mkdir(parents=True)

fuentes = set()
for origen, destino, portal in PAGINAS:
    html = (SRC / origen).read_text(encoding='utf-8')
    config = json.dumps({'api': API, 'portal': portal, 'urls': URLS}, ensure_ascii=False).replace('<', '\\u003c')
    assert html.count('<?!= config ?>') == 1, origen + ': falta el marcador de configuración'
    html = html.replace('<?!= config ?>', config)
    html = html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<link rel="icon" type="image/svg+xml" href="/favicon.svg">', 1)
    assert '<?' not in html, origen + ': quedó un scriptlet de Apps Script'
    for atributos, codigo in re.findall(r'<script([^>]*)>(.*?)</script>', html, flags=re.S):
        externo = re.search(r'src="([^"]+)"', atributos)
        if externo:
            assert 'integrity="sha384-' in atributos, origen + ': script externo sin huella de integridad'
            fuentes.add(externo.group(1))
        elif 'application/json' not in atributos:
            fuentes.add("'sha256-" + base64.b64encode(hashlib.sha256(codigo.encode('utf-8')).digest()).decode() + "'")
    # Salto de línea LF: es lo que el navegador usa para calcular la huella.
    (DST / destino).write_bytes(html.encode('utf-8'))
    print(f'{destino:14} <- {origen} ({len(html) // 1024} KB)')

shutil.copyfile(RAIZ / 'herramientas' / 'recursos' / 'logo_mark.svg', DST / 'favicon.svg')
plantilla = (RAIZ / 'firebase' / 'firebase.plantilla.json').read_text(encoding='utf-8')
(RAIZ / 'firebase' / 'firebase.json').write_text(plantilla.replace('__SCRIPTS__', ' '.join(sorted(fuentes))), encoding='utf-8')
print('firebase.json   <- firebase.plantilla.json (' + str(len(fuentes)) + ' scripts permitidos)')
