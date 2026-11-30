"""Catalog generator: offline metadata, local-only assets and release packaging."""
import importlib.util,json,tempfile,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent
spec=importlib.util.spec_from_file_location('plugin_catalog',ROOT/'tools/build-plugin-catalog.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
class CatalogTest(unittest.TestCase):
    def test_source_catalog_is_current_and_examples_are_complete(self):
        self.assertEqual(module.catalog(ROOT/'assets/plugins'),(ROOT/'assets/plugins/registry.js').read_text(encoding='utf-8'))
    def test_missing_and_escaping_assets_fail_without_writing_an_index(self):
        with tempfile.TemporaryDirectory() as directory:
            base=Path(directory);plugin=base/'example';plugin.mkdir()
            manifest={'id':'example','name':'Example','version':'1.0.0','apiVersion':1,'entry':'../outside.js'}
            (base/'outside.js').write_text('not allowed');(plugin/'plugin.json').write_text(json.dumps(manifest))
            with self.assertRaises(ValueError):module.catalog(base)
            self.assertFalse((base/'registry.js').exists())
            manifest['entry']='missing.js';(plugin/'plugin.json').write_text(json.dumps(manifest))
            with self.assertRaises(ValueError):module.catalog(base)
    def test_manifest_ids_match_folders_and_future_api_versions_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            base=Path(directory);plugin=base/'example';plugin.mkdir();(plugin/'plugin.js').write_text('')
            for item in [{'id':'other','apiVersion':1},{'id':'example','apiVersion':2}]:
                (plugin/'plugin.json').write_text(json.dumps({'name':'Example','version':'1.0.0',**item}))
                with self.assertRaises(ValueError):module.catalog(base)
if __name__=='__main__':unittest.main()
