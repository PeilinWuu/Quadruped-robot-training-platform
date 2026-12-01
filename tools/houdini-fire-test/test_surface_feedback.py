import unittest
import numpy as np
from scipy.sparse import diags
from surface_feedback import footprint, replace_local_return, seat_pilot


class SurfaceFeedbackTests(unittest.TestCase):
    def surface(self):
        return dict(position=np.array([[0.,0,0],[.05,0,0],[.1,0,0],[.05,0,.001],[.15,0,0]]),
                    normal=np.array([[0.,1,0]]*4+[[0,-1,0]]),
                    area=np.array([.01,.02,.01,.01,.01]),owner=np.array([1,1,1,2,1]),
                    edges=np.array([[0,1],[1,2],[1,3],[2,4]]))

    def test_energy_and_no_gap_or_backface_transfer(self):
        s=self.surface();k=footprint(s,.12)
        np.testing.assert_allclose(np.asarray(k.sum(axis=0)),1)
        self.assertGreater(k[2,0],0)
        self.assertEqual(k[3,1],0);self.assertEqual(k[4,2],0)
        original=diags(np.full(5,.25))
        updated=replace_local_return(original,s,.2,.12)
        power=np.array([4.,3,2,1,0])
        self.assertAlmostEqual(float((original@power).sum()),float((updated@power).sum()))

    def test_radius_follows_path_not_euclidean_shortcut(self):
        s=self.surface();s['position'][2]=[0,0,.01]
        k=footprint(s,.06)
        self.assertEqual(k[2,0],0)
        self.assertGreater(k[1,0],0)

    def test_pilot_stays_on_selected_connected_seat(self):
        s=self.surface();eligible=np.array([1,1,1,0,0],bool)
        mask=seat_pilot(s,eligible,np.array([0,0,0]),.06)
        np.testing.assert_array_equal(mask,[1,1,0,0,0])

    def test_contact_wraps_mesh_corner_without_crossing_gap_or_adding_energy(self):
        s=self.surface();s['normal'][2]=[1,0,0]
        original=diags(np.full(5,.25))
        old=replace_local_return(original,s,.2,.12)
        contact=replace_local_return(original,s,.2,.12,.35,.12)
        self.assertEqual(old[2,1],0)
        self.assertGreater(contact[2,1],0)
        self.assertEqual(contact[3,1],0)
        np.testing.assert_allclose(contact.sum(axis=0),original.sum(axis=0),atol=1e-12)
        self.assertGreaterEqual(contact.data.min(),0)

    def test_disconnected_same_owner_does_not_receive_contact_heat(self):
        s=self.surface();s['owner'][3]=1
        s['edges']=np.array([[0,1],[1,2],[2,4]])
        k=footprint(s,.2,allow_corners=True)
        self.assertEqual(k[3,1],0)

if __name__=='__main__':unittest.main()
