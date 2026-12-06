"""Open photos require exact identity and image-level CC0 rights."""
import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from photo_source_policy import candidate_allowed
from open_reference_photos import policies, CC0, commons_candidates, inat_candidates
from update_photos import FetchResult
import json

class Session:
    def __init__(self, payload): self.payload=payload; self.calls=0
    def get(self, url, **kwargs):
        self.calls+=1
        return FetchResult(json.dumps(self.payload).encode(), url, 'application/json')

class OpenReferenceTests(unittest.TestCase):
    def test_commons_exact_cultivar_and_cc0_only(self):
        name="Acer palmatum 'Seiryu'"
        meta={'LicenseShortName':{'value':'CC0'},'LicenseUrl':{'value':CC0},'AttributionRequired':{'value':'false'}}
        def page(title, metadata):
            return {'title':'File:'+title+'.jpg','imageinfo':[{'mime':'image/jpeg','width':800,'height':600,
                'url':'https://upload.wikimedia.org/wikipedia/commons/a/ab/test.jpg','extmetadata':metadata}]}
        session=Session({'query':{'pages':[page(name,meta),page('Acer palmatum',meta),page(name,{**meta,'LicenseShortName':{'value':'CC BY-NC'}})]}})
        rows=list(commons_candidates(name,name,session))
        self.assertEqual(len(rows),1)
        self.assertTrue(candidate_allowed(rows[0],policies()))
        for change in ({'license':'CC-BY-NC'}, {'imageUrl':'https://outside.test/test.jpg'}, {'matchedName':"Acer palmatum 'Bloodgood'"}):
            self.assertFalse(candidate_allowed({**rows[0],**change},policies()))
    def test_inaturalist_never_queries_cultivar(self):
        s=Session({})
        self.assertEqual(list(inat_candidates("Acer palmatum 'Seiryu'","Acer palmatum 'Seiryu'",s)),[])
        self.assertEqual(s.calls,0)
