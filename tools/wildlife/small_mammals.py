"""Level 2 forest mammals in body-radius units, facing along positive X."""


SPECIES = (
    'YELLOW_BELLIED_MARMOT', 'PIKA', 'RACCOON', 'VIRGINIA_OPOSSUM',
    'EASTERN_GRAY_SQUIRREL', 'CHIPMUNK', 'GROUNDHOG', 'EASTERN_COTTONTAIL',
    'BEAVER',
)


def body(m, sections, fur):
    m.loft('Back and flanks', [(x, 0, z, w, h) for x, z, w, h in sections], fur)


def head(m, sections, fur, nose='#302924'):
    m.loft('Face', [(x, 0, z, w, h) for x, z, w, h in sections], fur, 'head')
    x, z, w, h = sections[-1]
    m.ellipsoid('Nose leather', (x, 0, z + h * .25), (.055, max(.058, w), .047),
                nose, 'head', segments=8, rings=4)


def eyes(m, x, z, width, ring=None):
    for sign in (-1, 1):
        y = sign * width
        if ring:
            m.ellipsoid('Eye surround', (x - .012, y, z), (.102, .043, .095),
                        ring, 'head', segments=8, rings=4)
        m.ellipsoid('Eye', (x, y + sign * .022, z + .012), (.055, .039, .056),
                    '#252425', 'head', segments=8, rings=4)


def ear_pair(m, center, radii, outer, inner, sweep=.1, flare=.20):
    x, y, z = center
    rx, ry, rz = radii
    for sign in (-1, 1):
        rotation = (-sign * flare, -sweep, 0)
        m.ellipsoid('Pinna', (x, sign * y, z), radii, outer, 'head', rotation, 8, 4)
        m.ellipsoid('Ear lining', (x + rx * .43, sign * (y + ry * .16), z + rz * .08),
                    (rx * .73, ry * .68, rz * .75), inner, 'head', rotation, 8, 4)


def legs(m, front, hind, fur, paw, paw_length=.19, hind_scale=1.15):
    # Hip, hock and pad share one animation pivot for each limb.
    for pair, origin, width in [('F', front, .115), ('H', hind, .15)]:
        x, y, z = origin
        for sign, side in [(1, 'L'), (-1, 'R')]:
            part = 'leg' + pair + side
            hock = x - (.08 if pair == 'F' else .20)
            m.tube('Foreleg' if pair == 'F' else 'Haunch',
                   [(x, sign * y, z), (hock, sign * (y + .05), z * .48),
                    (hock + .035, sign * (y + .08), .09)],
                   [width * 1.23, width, width * .68], fur, part, 7)
            length = paw_length * (hind_scale if pair == 'H' else 1)
            m.ellipsoid('Paw', (hock + length * .55, sign * (y + .08), .082),
                        (length, width * .85, .075), paw, part, segments=8, rings=4)


def marmot(m, golden):
    fur, flank, face, paw = (
        ('#967758', '#ddb16a', '#816345', '#614c39') if golden else
        ('#907258', '#9f8567', '#806651', '#554b42'))
    body(m, [(-1.02,.42,.09,.11),(-.88,.53,.40,.33),(-.51,.57,.55,.46),
             (.00,.55,.54,.43),(.41,.57,.47,.37),(.73,.61,.34,.30)], fur)
    m.loft('Ochre brisket' if golden else 'Brisket',
           [(.05,0,.40,.43,.29),(.44,0,.42,.47,.30),(.79,0,.52,.32,.24)], flank)
    head(m, [(.55,.66,.28,.27),(.78,.72,.39,.32),(1.03,.71,.35,.28),
             (1.26,.62,.23,.18),(1.40,.61,.11,.085)], face)
    for side in (-1, 1):
        m.ellipsoid('Whisker pad', (1.24, side*.14,.61), (.19,.13,.12),
                    '#b09777' if golden else '#ae957a', 'head', segments=8, rings=4)
    eyes(m,.993,.84,.31, '#cabb93' if golden else None)
    ear_pair(m,(.76,.27,.92),(.10,.10,.13), fur,'#70584d')
    legs(m,(.53,.31,.50),(-.59,.34,.47),fur,paw,.18)
    length = 1.78 if golden else 1.55
    m.tube('Furred tail', [(-.83,.03,.46),(-1.06,.08,.38),(-1.33,.19,.29),
                            (-length,.26,.20)], [.18,.20,.16,.045],
           '#775840' if golden else '#67533f', 'tail', 8)


def pika(m):
    fur = '#a39075'
    body(m,[(-.82,.39,.08,.16),(-.69,.48,.38,.33),(-.30,.54,.49,.43),
            (.15,.52,.45,.40),(.55,.53,.36,.32),(.73,.56,.23,.24)],fur)
    head(m,[(.51,.60,.25,.24),(.72,.69,.38,.35),(.98,.67,.34,.29),
            (1.19,.58,.21,.17),(1.29,.57,.085,.07)], '#b29a79')
    ear_pair(m,(.71,.26,.99),(.125,.17,.215),'#655b50','#cab39b',.17,.26)
    eyes(m,.96,.77,.31,'#c9b897')
    legs(m,(.50,.30,.39),(-.40,.33,.40),fur,'#937e68',.16)


def raccoon(m):
    fur='#858679'
    body(m,[(-.99,.44,.10,.19),(-.80,.58,.47,.39),(-.40,.62,.57,.47),
            (.01,.59,.49,.42),(.43,.56,.40,.33),(.73,.60,.31,.28)],fur)
    head(m,[(.55,.63,.23,.22),(.74,.71,.39,.34),(.96,.72,.40,.29),
            (1.18,.66,.30,.21),(1.37,.57,.13,.11)], '#c1c1af')
    for s in (-1,1):
        m.tube('Black mask',[(1.28,s*.115,.69),(1.12,s*.255,.80),
                            (.94,s*.342,.82),(.77,s*.351,.76)],
               [.073,.119,.121,.06],'#343733','head',7)
        m.tube('Pale brow',[(1.15,s*.16,.858),(.99,s*.243,.94),(.82,s*.29,.917)],
               [.040,.059,.028],'#e2decb','head',6)
    eyes(m,1.045,.815,.343)
    ear_pair(m,(.70,.28,.96),(.14,.14,.21),'#d3d1bd','#4c4d47',.08,.28)
    legs(m,(.55,.31,.48),(-.59,.36,.51),'#686b61','#43443d',.23)
    points=[(-.82,0,.48),(-1.06,.04,.38),(-1.26,.12,.32),(-1.47,.22,.27),
            (-1.67,.33,.25),(-1.87,.44,.24),(-2.05,.56,.25),(-2.20,.66,.27)]
    widths=[.17,.23,.25,.245,.22,.19,.14,.035]
    for i in range(len(points)-1):
        m.tube('Tail ring %d' % (i+1),points[i:i+2],widths[i:i+2],
               '#4a4b44' if i%2==0 else '#b0ad96','tail',9)


def opossum(m):
    fur='#9c9e95'
    body(m,[(-1.02,.39,.10,.19),(-.81,.52,.39,.32),(-.50,.64,.48,.44),
            (-.12,.59,.46,.43),(.34,.53,.38,.34),(.67,.51,.31,.24)],fur)
    head(m,[(.47,.57,.26,.23),(.68,.60,.32,.27),(.92,.59,.28,.23),
            (1.16,.48,.19,.16),(1.48,.43,.066,.065)],'#d7d5c5','#da948e')
    eyes(m,.96,.665,.245,'#6b6862')
    ear_pair(m,(.69,.25,.84),(.095,.126,.19),'#343636','#8c7470',.11,.44)
    legs(m,(.49,.26,.43),(-.67,.29,.42),'#6a6c67','#b48782',.17)
    m.tube('Tail base',[(-.83,.03,.44),(-1.11,.05,.31),(-1.28,.08,.25)],
           [.14,.10,.076],fur,'tail')
    m.tube('Prehensile tail',[(-1.27,.08,.25),(-1.51,.13,.18),(-1.83,.27,.13),
                              (-2.08,.47,.17),(-2.11,.66,.26),(-1.98,.77,.31)],
           [.079,.067,.057,.044,.029,.011],'#c3998d','tail',8)


def squirrel(m, chipmunk):
    fur='#b28658' if chipmunk else '#97978b'
    belly='#ddc495' if chipmunk else '#d3d1bd'
    body(m,[(-.94,.51,.10,.15),(-.73,.57,.37,.35),(-.43,.62,.42,.41),
            (-.10,.57,.39,.36),(.23,.52,.33,.28),(.62,.57,.27,.26)],fur)
    head(m,[(.46,.60,.23,.22),(.70,.70,.32,.32),(.90,.70,.30,.27),
            (1.16,.61,.20,.17),(1.33,.59,.075,.065)],fur)
    for side in (-1,1):
        m.ellipsoid('Pale cheek',(.97,side*.215,.59),(.23,.112,.13),
                    belly,'head',segments=8,rings=4)
    ear_pair(m,(.69,.22,.96),(.09,.11,.18 if chipmunk else .225),fur,'#a88073',.17,.25)
    eyes(m,.92,.79,.265,belly)
    legs(m,(.41,.26,.45),(-.54,.32,.54),fur,'#96765a',.17,1.55)
    if chipmunk:
        for side in (-1,1):
            for lateral,color,width in [(.18,'#443e35',.044),(.26,'#e1c99a',.042),
                                        (.32,'#574638',.037)]:
                m.tube('Dorsal stripe',[(-.76,side*lateral*.79,.82-lateral*.21),
                       (-.49,side*lateral,.997-lateral*.48),(-.12,side*lateral,.946-lateral*.60),
                       (.26,side*lateral*.74,.794-lateral*.45)], [width*.45,width,width,width*.46],
                       color,'body',6)
            m.tube('Facial stripe',[(.66,side*.262,.81),(.84,side*.30,.814),
                                    (1.09,side*.242,.718)],
                   [.025,.052,.021], '#584534','head',6)
        m.tube('Tail brush',[(-.8,0,.55),(-1.14,.08,.51),(-1.44,.17,.65),
                             (-1.75,.27,.82),(-1.93,.34,.83)],
               [.12,.16,.18,.14,.037],'#946442','tail',8)
    else:
        path=[(-.80,.04,.55),(-1.10,.085,.59),(-1.27,.112,.87),(-1.27,.14,1.18),
              (-1.03,.19,1.45),(-.71,.23,1.53),(-.47,.27,1.46)]
        m.tube('Plume',path,[.15,.24,.33,.355,.33,.245,.066],'#817e73','tail',9)
        m.tube('Silver fringe',[(-1.26,.07,.55),(-1.49,.09,.86),(-1.48,.125,1.21),
              (-1.14,.16,1.62),(-.78,.21,1.70),(-.47,.265,1.47)],
              [.06,.12,.14,.12,.082,.029],'#bec0af','tail',7)


def rabbit(m):
    fur='#ab8c70'
    body(m,[(-1.01,.44,.08,.18),(-.85,.58,.43,.37),(-.49,.66,.51,.49),
            (-.10,.61,.45,.39),(.28,.55,.38,.32),(.66,.60,.26,.28)],fur)
    m.ellipsoid('Cotton tail',(-.99,.04,.65),(.245,.223,.235),'#e5dfcc','tail')
    head(m,[(.49,.67,.24,.22),(.74,.81,.33,.32),(.96,.78,.31,.28),
            (1.16,.66,.22,.17),(1.32,.65,.08,.07)],'#b8997c','#8f7067')
    ear_pair(m,(.59,.22,1.205),(.157,.109,.47),'#ae9275','#cdac9d',.47,.20)
    eyes(m,.95,.86,.283,'#cdb89a')
    legs(m,(.44,.28,.44),(-.56,.34,.54),fur,'#b9a488',.19,1.72)


def beaver(m):
    fur='#895f40'
    body(m,[(-1.08,.43,.10,.16),(-.88,.56,.45,.34),(-.51,.65,.56,.46),
            (-.09,.62,.54,.42),(.33,.58,.46,.36),(.73,.59,.31,.26)],fur)
    head(m,[(.48,.59,.28,.24),(.70,.68,.39,.31),(.98,.65,.37,.27),
            (1.20,.56,.29,.21),(1.36,.58,.15,.10)],'#92684a')
    eyes(m,.99,.77,.32)
    ear_pair(m,(.72,.26,.87),(.084,.09,.117),'#654d3a','#9b745b')
    for s in (-1,1):
        m.ellipsoid('Jowl',(1.21,s*.18,.54),(.18,.135,.12),'#ab825d',
                    'head',segments=8,rings=4)
        m.ellipsoid('Incisor',(1.30,s*.045,.45),(.06,.046,.095),'#d39449',
                    'head',segments=6,rings=3)
    legs(m,(.53,.32,.47),(-.61,.36,.46),'#77533b','#58473a',.20,1.47)
    m.loft('Scaly paddle',[(-2.07,.15,.12,.07,.035),(-1.92,.15,.13,.235,.058),
           (-1.64,.13,.17,.31,.079),(-1.37,.095,.21,.25,.083),(-1.13,.053,.265,.16,.090),
           (-.91,.016,.34,.14,.12)],'#5e4a3e','tail')
    for i in range(3):
        x=-1.84+i*.18
        z=.193+i*.029
        m.tube('Paddle ridge',[(x-.075,.02,z),(x,.14,z+.016),(x+.045,.27,z)],
               [.009,.014,.009],'#81695a','tail',5)


def build(m, species):
    if species == 'YELLOW_BELLIED_MARMOT':
        marmot(m, True)
    elif species == 'GROUNDHOG':
        marmot(m, False)
    elif species == 'EASTERN_GRAY_SQUIRREL':
        squirrel(m, False)
    elif species == 'CHIPMUNK':
        squirrel(m, True)
    else:
        builders = {'PIKA': pika, 'RACCOON': raccoon, 'VIRGINIA_OPOSSUM': opossum,
                    'EASTERN_COTTONTAIL': rabbit, 'BEAVER': beaver}
        builders[species](m)
