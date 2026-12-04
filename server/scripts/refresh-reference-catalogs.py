"""Daily official reference refresh. No patient data; publish only validated paired releases."""
import argparse
from datetime import date, datetime, timezone
import fcntl
import gzip
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import urllib.parse
import urllib.request
import uuid

PFPB = 'https://www.gov.br/saude/pt-br/composicao/sectics/farmacia-popular/codigos-de-barras'
CMED = 'https://www.gov.br/anvisa/pt-br/assuntos/medicamentos/cmed/precos/precos'
ANVISA = 'https://dados.anvisa.gov.br/dados/DADOS_ABERTOS_MEDICAMENTOS.csv'
ALLOWED = {'www.gov.br', 'dados.anvisa.gov.br'}
SERVER = Path(__file__).resolve().parent.parent


def checked_url(url):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != 'https' or parsed.hostname not in ALLOWED or parsed.username or parsed.password or parsed.port not in (None, 443):
        raise ValueError('Unexpected official source URL')
    return url


class Redirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        checked_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(url, maximum=150*1024*1024):
    request = urllib.request.Request(checked_url(url), headers={'User-Agent': 'MyDoctor-ReferenceRefresh/1.0', 'Accept-Encoding': 'identity'})
    with urllib.request.build_opener(Redirects()).open(request, timeout=90) as response:
        checked_url(response.url)
        data = response.read(maximum+1)
    if not data or len(data) > maximum:
        raise ValueError('Empty or oversized official source')
    return data


class Links(HTMLParser):
    def __init__(self):
        super().__init__(); self.links = []; self.tiles = []; self.article = None; self.anchor = None
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'article': self.article = {'links': [], 'text': []}
        if tag == 'a' and attrs.get('href'):
            self.anchor = [attrs['href'], []]
            if self.article is not None: self.article['links'].append(attrs['href'])
    def handle_data(self, text):
        if self.anchor is not None: self.anchor[1].append(text)
        if self.article is not None: self.article['text'].append(text)
    def handle_endtag(self, tag):
        if tag == 'a' and self.anchor is not None:
            self.links.append((self.anchor[0], ' '.join(self.anchor[1]))); self.anchor = None
        if tag == 'article' and self.article is not None:
            self.tiles.append((self.article['links'], ' '.join(self.article['text']))); self.article = None


def page(url):
    result = Links(); result.feed(download(url, 5*1024*1024).decode('utf8')); return result


def iso(value):
    return datetime.strptime(value, '%d/%m/%Y').date().isoformat()


def discover_pfpb():
    root = page(PFPB)
    years = [urllib.parse.urljoin(PFPB+'/', href).rstrip('/') for href, _ in root.links if re.search(r'/codigos-de-barras/20\d\d/?$', href)]
    pages = sorted(set(years), reverse=True)[:2] or [PFPB]
    choices = []
    for url in pages:
        document = page(url)
        for links, text in document.tiles:
            if not re.search(r'lista de medicamentos', text, re.I): continue
            dates = re.findall(r'(?:Atualiza[çc][aã]o|Atualizada em)\s*:?\s*(\d{2}/\d{2}/\d{4})', text, re.I)
            for href in links:
                if '.pdf' in href.lower() and 'medicamento' in href.lower() and dates:
                    choices.append((iso(dates[0]), urllib.parse.urljoin(url+'/', href).removesuffix('/view')))
    if not choices: raise ValueError('PFPB source layout changed: no dated medication PDF')
    return max(choices)


def discover_cmed():
    candidates = [urllib.parse.urljoin(CMED, href) for href, title in page(CMED).links if 'pmc' in (title+' '+href).lower() and '.xlsx' in href.lower() and 'pmvg' not in href.lower()]
    if len(set(candidates)) != 1: raise ValueError('CMED source layout changed: expected one PMC workbook')
    return candidates[0].removesuffix('/view')


def workbook_date(path):
    from openpyxl import load_workbook
    book = load_workbook(path, read_only=True, data_only=True)
    try:
        values = [str(row[0]) for row in book['Cabeçalho'].iter_rows(max_row=6, values_only=True)]
        dates = {iso(d) for value in values for d in re.findall(r'\d{2}/\d{2}/\d{4}', value)}
        if len(dates) != 1: raise ValueError('CMED edition not uniquely identified in workbook')
        return dates.pop()
    finally: book.close()


def read_catalog(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def validate_pair(directory, prior=None):
    a = read_catalog(directory/'anvisa-medications.json.gz'); p = read_catalog(directory/'pharmacy-popular.json.gz')
    if len(a['items']) < 1000 or len(p['items']) < 300: raise ValueError('Incomplete reference release')
    if p['anvisaEdition'] != a['importedOn']: raise ValueError('Mismatched catalog editions')
    registrations = {row[0] for row in a['items']}
    if any(row[2] and row[2] not in registrations for row in p['items']): raise ValueError('Invalid cross-reference')
    if prior:
        old_a = read_catalog(prior/'anvisa-medications.json.gz'); old_p = read_catalog(prior/'pharmacy-popular.json.gz')
        if p['edition'] < old_p['edition'] or p['cmedEdition'] < old_p['cmedEdition']: raise ValueError('Official source is older than installed release')
        for new, old in ((a, old_a), (p, old_p)):
            if len(new['items']) < .85*len(old['items']) or len(new['items']) > 1.5*len(old['items']):
                raise ValueError('Unexpected reference count change; manual review required')
    return {'anvisa': len(a['items']), 'pharmacyPopular': len(p['items'])}


def run(storage):
    storage.mkdir(parents=True, exist_ok=True)
    with (storage/'refresh.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX|fcntl.LOCK_NB)
        now = datetime.now(timezone.utc).isoformat()
        prior = (storage/'current').resolve() if (storage/'current').exists() else SERVER/'data'
        print('Conferindo publicações PFPB e CMED...', flush=True)
        edition, pdf_url = discover_pfpb(); xlsx_url = discover_cmed()
        with tempfile.TemporaryDirectory(prefix='mydoctor-reference-') as temp:
            temp = Path(temp)
            for name, url in [('anvisa.csv', ANVISA), ('pfpb.pdf', pdf_url), ('pmc.xlsx', xlsx_url)]:
                print('Baixando fonte oficial: '+name, flush=True)
                (temp/name).write_bytes(download(url))
            if not (temp/'pfpb.pdf').read_bytes().startswith(b'%PDF-') or not (temp/'pmc.xlsx').read_bytes().startswith(b'PK'):
                raise ValueError('Official source returned an unexpected file format')
            cmed_edition = workbook_date(temp/'pmc.xlsx')
            if max(edition, cmed_edition) > date.today().isoformat(): raise ValueError('Future official edition')
            hashes = {name: hashlib.sha256((temp/name).read_bytes()).hexdigest() for name in ['anvisa.csv','pfpb.pdf','pmc.xlsx']}
            old_a = read_catalog(prior/'anvisa-medications.json.gz'); old_p = read_catalog(prior/'pharmacy-popular.json.gz')
            if hashes == {'anvisa.csv': old_a.get('sourceSha256'), 'pfpb.pdf': old_p.get('pfpbSha256'), 'pmc.xlsx': old_p.get('cmedSha256')}:
                report = {'checkedAt': now, 'changed': False, 'edition': old_p['edition'], 'cmedEdition': old_p['cmedEdition']}
            else:
                release = storage/'releases'/uuid.uuid4().hex; release.mkdir(parents=True)
                try:
                    if hashes['anvisa.csv'] == old_a.get('sourceSha256'):
                        shutil.copyfile(prior/'anvisa-medications.json.gz', release/'anvisa-medications.json.gz')
                    else:
                        subprocess.run(['python3', str(SERVER/'scripts/import-anvisa-catalog.py'), str(temp/'anvisa.csv'), date.today().isoformat(), '--out', str(release/'anvisa-medications.json.gz')], check=True, timeout=240)
                    subprocess.run(['python3', str(SERVER/'scripts/import-pharmacy-popular.py'), str(temp/'pfpb.pdf'), edition, str(temp/'pmc.xlsx'), cmed_edition, '--anvisa', str(release/'anvisa-medications.json.gz'), '--out', str(release/'pharmacy-popular.json.gz')], check=True, timeout=240)
                    counts = validate_pair(release, prior)
                    report = {'checkedAt': now, 'changed': True, 'edition': edition, 'cmedEdition': cmed_edition, 'counts': counts, 'sources': {'pfpb':pdf_url,'cmed':xlsx_url,'anvisa':ANVISA}}
                    (release/'manifest.json').write_text(json.dumps(report))
                    next_link = storage/'current.next'; next_link.unlink(missing_ok=True); next_link.symlink_to(release)
                    next_link.replace(storage/'current')
                except BaseException:
                    shutil.rmtree(release); raise
                # Retain two earlier public catalog releases for operational rollback.
                others = sorted((d for d in (storage/'releases').iterdir() if d.is_dir() and d != release), key=lambda d:d.stat().st_mtime, reverse=True)
                for obsolete in others[2:]: shutil.rmtree(obsolete)
            status = storage/'last-success.next'; status.write_text(json.dumps(report)); status.replace(storage/'last-success.json')
            print(json.dumps(report), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('--storage', type=Path, required=True)
    args = parser.parse_args()
    try: run(args.storage.resolve())
    except Exception as error:
        print('Official reference refresh failed ('+type(error).__name__+'): '+str(error)[:240]+'. Previous catalogs preserved.', flush=True)
        raise SystemExit(1)
