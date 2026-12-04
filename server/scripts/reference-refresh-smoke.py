import gzip
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('refresh',Path(__file__).with_name('refresh-reference-catalogs.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class RefreshTests(unittest.TestCase):
    def test_sources(self):
        for url in ['http://www.gov.br/a','https://example.com/a','https://www.gov.br:444/a','https://user@www.gov.br/a']:
            with self.assertRaises(ValueError):m.checked_url(url)
        year=m.PFPB+'/2026'
        source={m.PFPB:f'<a href="{year}">2026</a>',year:'<article><a href="old-medicamentos.pdf/view">Lista de Medicamentos</a>Atualização: 01/10/2026</article><article><a href="new-medicamentos.pdf/view">Lista de Medicamentos</a>Atualização: 16/10/2026</article>',m.CMED:'<a href="/lista_pmc.xlsx/@@download/file">PMC - xls</a>'}
        with patch.object(m,'download',side_effect=lambda url,*_:source[url].encode()):
            edition,url=m.discover_pfpb();self.assertEqual(edition,'2026-10-16');self.assertTrue(url.endswith('new-medicamentos.pdf'));self.assertIn('lista_pmc.xlsx',m.discover_cmed())
        with patch.object(m,'download',return_value=b'<html>layout changed</html>'):
            with self.assertRaises(ValueError):m.discover_pfpb()
    def test_release_guards(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);a={'importedOn':'2026-12-04','items':[[str(100000000+i),'Name','Ingredient'] for i in range(1000)]};p={'edition':'2026-12-01','cmedEdition':'2026-12-01','anvisaEdition':'2026-12-04','items':[[str(1000000000000+i),'Name','100000000',None,None] for i in range(300)]}
            def write():
                (root/'anvisa-medications.json.gz').write_bytes(gzip.compress(json.dumps(a).encode()));(root/'pharmacy-popular.json.gz').write_bytes(gzip.compress(json.dumps(p).encode()))
            write();self.assertEqual(m.validate_pair(root)['pharmacyPopular'],300)
            p['items'][0][2]='999999999';write()
            with self.assertRaises(ValueError):m.validate_pair(root)
            p['items'][0][2]='100000000';p['anvisaEdition']='2020-01-01';write()
            with self.assertRaises(ValueError):m.validate_pair(root)
if __name__=='__main__':unittest.main()
