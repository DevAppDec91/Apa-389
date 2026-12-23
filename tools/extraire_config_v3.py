"""Extrait le référentiel du classeur APA-V3.xlsm (feuille Config) vers src/main/seed_apa_v3.json.
Les destinataires (noms et adresses) ne sont PAS extraits : ils ne doivent pas figurer dans le code (dépôt public) ;
ils se chargent dans l'application (APA et destinataires → Import des adresses).
Usage : python3 -I tools/extraire_config_v3.py APA-V3.xlsm"""
import json, sys, hashlib, openpyxl
wb = openpyxl.load_workbook(sys.argv[1], data_only=True)
ws = wb['Config']
v = lambda c: ws[c].value
apa = []
for r in range(2, ws.max_row + 1):
    i, n, s = ws.cell(r, 1).value, ws.cell(r, 2).value, ws.cell(r, 3).value
    if i and n:
        apa.append({'id': 'apa-' + hashlib.sha1(f'{i}|{n}|{s}'.encode()).hexdigest()[:12], 'installation': str(i).strip(), 'nom': str(n).strip(), 'sara_id': s, 'actif': 1})
def e(col, r0):
    return {'tps': v(f'{col}{r0}'), 'rdtA': v(f'{col}{r0+1}'), 'tpsBdf': v(f'{col}{r0+2}'), 'bdfA': v(f'{col}{r0+3}'), 'rdtB': v(f'{col}{r0+4}'), 'bdfB': v(f'{col}{r0+5}')}
out = {
  'source': 'APA-V3.xlsm, feuille Config',
  'apa': apa,
  'etalonnage': {'LB5500-1': {'definitif': e('G', 1), 'depistage': e('H', 1)}, 'LB5500-2': {'definitif': e('G', 8), 'depistage': e('H', 8)}},
  'sd': {'definitif': {'a': v('G17'), 'b': v('G18')}, 'depistage': {'a': v('G15'), 'b': v('G16')}},
  'chemins': {'resultats': v('J1'), 'depistage': v('J2'), 'definitif': v('J3'), 'erreur': v('J5'), 'xml': v('J6'), 'rapports': v('J7'), 'autre': v('J8')}
}
json.dump(out, open('src/main/seed_apa_v3.json', 'w'), ensure_ascii=False, indent=1)
print(len(apa), 'APA')
