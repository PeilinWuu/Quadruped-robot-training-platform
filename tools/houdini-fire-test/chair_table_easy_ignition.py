"""Explicit hypothetical easier-ignition table, with original geometry and heat budgets."""
import argparse,copy
import chair_table_sensitivity as study

ROOT=study.BASE.parent/'chair-table-easy-v1'
EASY=dict(activationEnergy=110000.,legacyGates=dict(ignitionK=520.,holdK=480.,ignitionFlux=.0002,holdFlux=.00008))
CASES={'kinetics':dict(activationEnergy=115000.),'gates':dict(legacyGates=EASY['legacyGates']),
       'easy':EASY,'no-cross':dict(**EASY,cutSeconds=0.),'cut-45':dict(**EASY,cutSeconds=45.)}

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('cases',nargs='+',choices=list(CASES));p.add_argument('--half',action='store_true');a=p.parse_args()
    study.ROOT=ROOT;study.CASES=copy.deepcopy(CASES)
    for name in a.cases:study.run(name,a.half)
