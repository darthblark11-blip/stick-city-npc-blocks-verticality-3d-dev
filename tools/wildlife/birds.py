"""Faceted forest birds, in a spread-wing pose with independently moving wings."""
from math import cos, hypot, sin
from typing import NamedTuple


class Bird(NamedTuple):
    wing_form: str
    mantle: str
    breast: str
    crown: str
    coverts: str
    primaries: str
    tail: str
    bill: str
    span: float  # One wing, measured from the body centerline.
    width: float
    skull: float


BIRDS = {
    'BALD_EAGLE': Bird('broad', '#634636', '#493427', '#f3eddb', '#634d41', '#332b29', '#e9e4d4', '#e5b33a', 2.15, .40, .235),
    'RED_TAILED_HAWK': Bird('broad', '#845e40', '#ddc6a2', '#846447', '#936e4c', '#51473f', '#be613b', '#574d43', 1.90, .36, .218),
    'RED_SHOULDERED_HAWK': Bird('broad', '#845c43', '#c78352', '#9b7153', '#b05b3c', '#48423d', '#514640', '#453e38', 1.75, .33, .204),
    'PEREGRINE_FALCON': Bird('pointed', '#53677a', '#e1d1b4', '#293b4b', '#62798b', '#344553', '#4d6070', '#514641', 1.86, .30, .208),
    'BARRED_OWL': Bird('round', '#756452', '#d5c2a8', '#9c8b76', '#9f8971', '#6a584a', '#887461', '#d5aa59', 1.83, .40, .323),
    'WILD_TURKEY': Bird('round', '#68533f', '#53453b', '#82a8b7', '#88704e', '#66584b', '#b78b5b', '#ba9972', 1.40, .46, .160),
    'DUSKY_GROUSE': Bird('round', '#675f58', '#97928b', '#656361', '#766e62', '#55514f', '#555052', '#4f473f', 1.33, .40, .202),
    'CLARKS_NUTCRACKER': Bird('fan', '#9fa5a4', '#bdc1ba', '#afb3b0', '#484b4d', '#252a2c', '#343a3c', '#272b28', 1.48, .31, .202),
    'STELLERS_JAY': Bird('fan', '#325780', '#436996', '#2c333d', '#4377a8', '#294966', '#386b98', '#33363a', 1.42, .30, .197),
    'PILEATED_WOODPECKER': Bird('fan', '#383a3a', '#3f4040', '#393e3f', '#484a48', '#292f30', '#303536', '#85867e', 1.44, .295, .185),
    'WARBLER': Bird('small', '#979447', '#edcd5a', '#d7bd50', '#9a9957', '#656b47', '#878c52', '#51463a', 1.14, .255, .18),
    'THRUSH': Bird('small', '#9b7252', '#e1caa9', '#a37a59', '#987252', '#72604e', '#986748', '#6f5944', 1.26, .28, .185),
    'JAY': Bird('fan', '#608aa7', '#c5d1d3', '#6296b7', '#739fbd', '#354d67', '#507d9e', '#343b3f', 1.44, .305, .205),
}
SPECIES = tuple(BIRDS)
RAPTORS = {'BALD_EAGLE', 'RED_TAILED_HAWK', 'RED_SHOULDERED_HAWK', 'PEREGRINE_FALCON', 'BARRED_OWL'}
GROUND_BIRDS = {'WILD_TURKEY', 'DUSKY_GROUSE'}
JAYS = {'JAY', 'STELLERS_JAY'}


def outward_mesh(m, name, vertices, faces, color, part):
    # Each component here is a convex section or feather. Orient mirrored
    # faces from the center so they receive the same lighting on either wing.
    center = [sum(v[k] for v in vertices) / len(vertices) for k in range(3)]
    oriented = []
    for face in faces:
        a, b, c = [vertices[i] for i in face[:3]]
        u = [b[k] - a[k] for k in range(3)]
        v = [c[k] - a[k] for k in range(3)]
        normal = (u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0])
        if sum(normal[k] * (a[k] - center[k]) for k in range(3)) < 0:
            face = tuple(reversed(face))
        oriented.append(face)
    m.mesh(name, vertices, oriented, color, part)


def feather(m, name, root, tip, width, color, part, depth=.022):
    """A tapered pennon with two vanes and a raised central shaft."""
    dx, dy, dz = (tip[i]-root[i] for i in range(3))
    length = hypot(dx, dy)
    px, py = -dy/length, dx/length
    def point(t, side, height):
        return (root[0]+t*dx+px*side, root[1]+t*dy+py*side, root[2]+t*dz+height)
    vertices = [root, point(.39,-width,0), point(.72,-width*.7,0), tip,
                point(.72,width*.8,0), point(.39,width,0), point(.48,0,depth), point(.48,0,-depth)]
    faces = []
    for i in range(6):
        faces.extend(((i,(i+1)%6,6), ((i+1)%6,i,7)))
    outward_mesh(m, name, vertices, faces, color, part)


def wings(m, species, bird):
    # Sections give the proximal wing actual thickness. The fan of distal
    # feathers forms the trailing edge and the silhouette of the wingtip.
    swept = bird.wing_form == 'pointed'
    broad = bird.wing_form in ('round', 'broad')
    wrist = .64 if swept else .68
    for sign, label in ((1,'L'), (-1,'R')):
        part = 'wing'+label
        span = bird.span
        sections = [(.13,.39,-.40,.67,.085), (.31,.47,-.62,.72,.095),
                    (.52,.39 if broad else .29,-.74,.745,.067),
                    (wrist,.23 if broad else -.02,-.68,.72,.049), (.84,-.1 if broad else -.32,-.55,.69,.016)]
        vertices=[]
        for width, front, back, z, thick in sections:
            y=sign*span*width
            chord=front-back
            vertices.extend([(front,y,z),(front-.34*chord,y,z+thick),
                             (back,y,z-.015),(front-.46*chord,y,z-thick*.7)])
        faces = [(0,1,2,3),(16,17,18,19)]
        for j in range(len(sections)-1):
            for k in range(4):
                a=j*4+k; b=j*4+(k+1)%4
                faces.extend(((a,b,b+4),(a,b+4,a+4)))
        outward_mesh(m, label+' wing coverts', vertices, faces, bird.coverts, part)
        count = 7 if broad else 5
        for i in range(count):
            u=i/(count-1)
            x=.25-.8*u if broad else .09-.70*u
            tip_x=x-(.19+.10*u) if broad else x-(.83-.41*u)
            reach=(.95+.12*sin((.15+u*.76)*3.142)-.23*u if broad else 1.10-.29*u)
            base=(x+.02,sign*span*(.57-.12*u),.727-.029*u)
            tip=(tip_x,sign*span*reach,.66-.024*u)
            color=bird.primaries if species!='CLARKS_NUTCRACKER' or i<3 else '#e2e5dc'
            feather(m, f'{label} primary {i+1}', base, tip, .092 if broad else .084, color, part)
        if species in ('RED_SHOULDERED_HAWK','BARRED_OWL','JAY','STELLERS_JAY','WILD_TURKEY','DUSKY_GROUSE'):
            bar = {'RED_SHOULDERED_HAWK':'#d4c7b3','JAY':'#cddade','STELLERS_JAY':'#293c5d',
                   'WILD_TURKEY':'#b6aa96','BARRED_OWL':'#62574d','DUSKY_GROUSE':'#aca394'}[species]
            for i in range(3):
                y=span*(.43+.105*i)
                feather(m,f'{label} covert bar {i+1}',(.25-i*.04,sign*y,.795-i*.013),
                        (-.56,sign*(y+.11),.755-i*.011),.039,bar,part,.006)
        if species=='PILEATED_WOODPECKER':
            feather(m,label+' white primary flash',(-.10,sign*span*.46,.818),(-.55,sign*span*.76,.743),.068,'#e0e2d7',part,.007)


def tail(m,species,bird):
    fan=species in GROUND_BIRDS
    spread=.91 if species=='WILD_TURKEY' else .70 if fan else .39 if bird.wing_form=='broad' else .24
    length=1.13 if species in JAYS or species=='PILEATED_WOODPECKER' else 1.00 if fan else .87
    count=11 if fan else 7
    for i in range(count):
        u=2*i/(count-1)-1
        angle=u*spread
        z=.72
        root=(-.50,.075*u,z)
        tip=(-.55-length*cos(angle),length*sin(angle),z+(.83 if species=='WILD_TURKEY' else .23 if fan else -.10)*cos(angle))
        color=bird.tail
        if species=='CLARKS_NUTCRACKER' and abs(u)>.60: color='#dce1db'
        if species=='PILEATED_WOODPECKER': tip=(tip[0]+abs(u)*.23,tip[1],tip[2])
        feather(m,f'Tail feather {i+1}',root,tip,.119 if fan else .082,color,'tail')
        if fan or species in ('RED_SHOULDERED_HAWK', 'JAY'):
            # Transverse subterminal band follows the fan across overlapping vanes.
            dx,dy,dz=(tip[k]-root[k] for k in range(3)); t=.83
            p=(root[0]+t*dx,root[1]+t*dy,root[2]+t*dz+.014)
            feather(m,f'Tail band {i+1}',(p[0]+.037,p[1]-.074,p[2]),(p[0]-.013,p[1]+.074,p[2]),
                    .027,'#302b2a' if species=='WILD_TURKEY' else '#c5bfb0','tail',.005)


def face(m,species,bird):
    owl=species=='BARRED_OWL'
    tall=species=='WILD_TURKEY'
    z=1.12 if tall else .94
    skull=bird.skull
    head_x=.80
    m.ellipsoid('Crown and cheeks',(head_x,0,z),(skull*1.20,skull,skull),bird.crown,'head')
    for side in (-1,1):
        if owl:
            m.ellipsoid('Facial disc',(head_x+.14,side*.134,z+.02),(.17,.145,.177),'#c7b9a1','head')
        elif species in ('PILEATED_WOODPECKER','PEREGRINE_FALCON','JAY'):
            m.ellipsoid('Pale cheek',(head_x+.008,side*skull*.76,z-.028),(skull*.84,skull*.33,skull*.52),'#e2d9bf','head')
        if species=='PEREGRINE_FALCON':
            m.tube('Malar stripe',[(head_x+.075,side*skull*.87,z+.042),
                (head_x+.030,side*skull*.96,z-.135)], [.042,.036], '#28353d','head',sides=6)
        if species=='PILEATED_WOODPECKER':
            m.tube('White neck stripe',[(.58,side*.175,.77),(.70,side*.178,.88),(.85,side*.158,.94)],
                   [.035,.033,.024],'#ebe7d6','head',sides=6)
        ex=head_x+(skull*.77 if owl else skull*.43)
        ey=side*(.137 if owl else skull*.84)
        ez=z+skull*.26
        if species in RAPTORS and not owl:
            m.ellipsoid('Iris',(ex,ey,ez),(.055,.035,.047),'#bd8c3d','head',segments=8,rings=4)
        m.ellipsoid('Eye',(ex+.012,ey+side*.015,ez+.004),(.046 if owl else .030,.026,.042 if owl else .029),
                    '#191d1c','head',segments=8,rings=4)
    if species in RAPTORS:
        end=head_x+skull+.145
        m.tube('Hooked bill',[(head_x+skull*.69,0,z-.02),(end-.059,0,z-.02),(end,0,z-.047),(end-.012,0,z-.139)],
               [.082 if not owl else .060,.065,.039,.007],bird.bill,'head',sides=8)
    else:
        reach=.32 if species in ('PILEATED_WOODPECKER','CLARKS_NUTCRACKER') else .21 if species in JAYS else .16
        end=head_x+skull+reach
        m.loft('Tapered bill',[(head_x+skull*.64,0,z-.034,.064,.064),
               (end-.075,0,z-.048,.034,.029),(end,0,z-.057,.004,.007)],bird.bill,'head',sides=8)
    if species in JAYS or species=='PILEATED_WOODPECKER':
        color='#cf4438' if species=='PILEATED_WOODPECKER' else bird.crown
        for i in (-1,0,1):
            m.tube('Swept crest plume',[(.84,.045*i,z+skull*.58),(.755,.057*i,z+skull*1.12),(.59,.062*i,z+skull*1.72-abs(i)*.05)],
                   [.084,.077,.007],color,'head',sides=7)
    if tall:
        m.tube('Cranberry wattle',[(.82,0,z-.05),(.86,0,.93),(.84,0,.82)],
               [.073,.084,.021],'#a94443','head',sides=8)
        m.tube('Snood',[(.94,0,z+.045),(1.01,.025,z+.010),(1.04,.042,z-.081)],
               [.044,.039,.013],'#bb5952','head',sides=7)


def feet(m,species):
    raptor=species in RAPTORS
    color='#bca15e' if raptor or species in GROUND_BIRDS else '#756754'
    for side,label in ((1,'L'),(-1,'R')):
        part='legF'+label
        y=.145*side
        m.tube(label+' tarsus',[(-.06,y,.45),(-.12,y,.24),(-.025,y,.061)],
               [.048,.039,.028],color,part,sides=6)
        for toe in (-1,0,1,2):
            dx=-.135 if toe==2 else .17-.034*abs(toe)
            dy=.015*side if toe==2 else .076*toe
            m.tube(label+' toe '+str(toe),[(-.025,y,.063),(dx*.65-.025,y+dy*.69,.039),(dx-.025,y+dy,.033)],
                   [.026,.020,.008],color,part,sides=5)
            if raptor:
                m.tube(label+' talon '+str(toe),[(dx-.035,y+dy,.044),(dx+(.015 if toe!=2 else -.027),y+dy,.032),
                       (dx+(.016 if toe!=2 else -.025),y+dy,.007)], [.018,.014,.004], '#3c342c',part,sides=5)


def build(m,species):
    bird=BIRDS[species]
    width=bird.width
    deep=.32 if species in GROUND_BIRDS or species=='BARRED_OWL' else .245
    m.loft('Breast and flanks',[(-.77,0,.61,.048,.045),(-.56,0,.62,width*.72,deep*.67),
           (-.13,0,.64,width,deep),(.28,0,.66,width*.96,deep*1.1),(.53,0,.72,width*.69,deep*.83),
           (.67,0,.77,width*.36,deep*.48)],bird.breast,sides=12)
    m.loft('Mantle and rump',[(-.77,0,.65,.04,.04),(-.53,0,.72,width*.70,.12),
           (-.11,0,.77,width*.96,.16),(.24,0,.79,width*.86,.16),(.53,0,.83,width*.52,.10)],bird.mantle,sides=12)
    turkey=species=='WILD_TURKEY'
    m.tube('Nape',[(.36,0,.72),(.55,0,.82),(.67,0,.95 if turkey else .86),(.79,0,1.10 if turkey else .94)],
           [width*.69,width*.65,.105 if turkey else bird.skull*.80,bird.skull*.71],
           '#9c5c59' if turkey else bird.crown,'head',sides=9)
    if species=='THRUSH' or species=='BARRED_OWL':
        for side in (-1,1):
            for i in range(4):
                x=-.14+.125*i
                m.ellipsoid('Breast markings',(x,side*width*.91,.684+.013*(i%2)),
                            (.045,.029,.041 if species=='THRUSH' else .087),'#785e47','body',segments=6,rings=3)
    wings(m,species,bird)
    tail(m,species,bird)
    feet(m,species)
    face(m,species,bird)
