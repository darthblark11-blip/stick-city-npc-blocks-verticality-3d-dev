"""Level 2 ungulates, in wildlife body-radius units with the nose toward +X."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Coat:
    flank: str
    neck: str
    belly: str
    rump: str
    leg: str
    ear: str
    shoulder: float
    hip: float
    width: float
    depth: float
    head: float


COATS = {
    "MOOSE": Coat("#594337", "#48362d", "#806a52", "#604c3d", "#ac9d82",
                  "#af9276", 1.35, 1.21, .37, .40, 1.60),
    "ELK": Coat("#ab784e", "#50382c", "#a78862", "#e5c89b", "#75533d",
                "#b58f75", 1.19, 1.15, .33, .35, 1.61),
    "BIGHORN_SHEEP": Coat("#9b8062", "#846c52", "#ded0b0", "#eee0bc",
                          "#a48d70", "#c8a088", .95, .99, .39, .35, 1.22),
    "MULE_DEER": Coat("#8c7966", "#826f5d", "#d7c8ae", "#dfd1b4", "#a7947c",
                      "#c6a995", 1.09, 1.14, .29, .31, 1.46),
    "WHITE_TAILED_DEER": Coat("#a77751", "#9a6c48", "#e1cfaf", "#a77d5a",
                              "#b59270", "#c8957f", 1.07, 1.13, .27, .30, 1.43),
}
SPECIES = tuple(COATS)

HOOF = "#302b29"
NOSE = "#302926"
EYE = "#191817"


def legs(m, species, c):
    for fore in (True, False):
        root_x = .46 if fore else -.63
        root_z = c.shoulder if fore else c.hip
        root_y = c.width * .66
        for sign, side in ((1, "L"), (-1, "R")):
            part = "leg" + ("F" if fore else "H") + side
            # The hind limb has a forward-facing stifle and a backward-facing hock.
            if fore:
                points = [(root_x, root_y, root_z),
                          (root_x - .08, root_y + .025, root_z * .70),
                          (root_x + .025, root_y + .040, root_z * .46),
                          (root_x - .010, root_y + .052, .19)]
            else:
                points = [(root_x, root_y, root_z),
                          (root_x + .17, root_y + .025, root_z * .65),
                          (root_x - .12, root_y + .052, root_z * .41),
                          (root_x - .09, root_y + .061, .19)]
            points = [(x, y * sign, z) for x, y, z in points]
            heavy = 1.23 if species in ("MOOSE", "BIGHORN_SHEEP") else 1.0
            radii = [(.162 if fore else .19) * heavy, .113 * heavy, .069 * heavy]
            m.tube(part + " upper", points[:3], radii, c.flank, part, sides=8)
            ankle_x, ankle_y, _ = points[-1]
            m.tube(part + " cannon", points[2:] + [(ankle_x + .043, ankle_y, .075)],
                   [radii[-1], .043 * heavy, .058 * heavy], c.leg, part, sides=7)
            for toe in (-1, 1):
                y = ankle_y + toe * .027 * heavy
                m.loft(part + (" outer toe" if toe == sign else " inner toe"),
                       [(ankle_x - .029, y, .068, .016, .040),
                        (ankle_x + .048, y, .072, .030 * heavy, .062),
                        (ankle_x + .143 * heavy, y + toe * .009, .040, .018, .032)],
                       HOOF, part, sides=6)


def ears(m, species, c):
    long = species == "MULE_DEER"
    length = .44 if long else .31 if species == "MOOSE" else .26
    width = .13 if long else .105
    for sign, side in ((1, "L"), (-1, "R")):
        x, y, z = .94, sign * .107, c.head + .12
        def point(t, w, h):
            return (x - t * length * .45 + w, y + sign * length * t,
                    z + t * length * .70 + h)
        hull = [point(0, 0, 0), point(.33, -width, 0),
                point(.78, -width * .74, .025), point(1, 0, 0),
                point(.77, width * .68, .025), point(.32, width, 0)]
        verts = hull + [point(.5, 0, .062), point(.48, 0, -.045)]
        faces = []
        for i in range(6):
            j = (i + 1) % 6
            faces.extend([(i, j, 6), (j, i, 7)])
        # The hull follows its tip counterclockwise on the right ear.
        if sign > 0:
            faces = [face[::-1] for face in faces]
        m.mesh(side + " cupped ear", verts, faces, c.neck, "head")
        inset = [point(.16, .012, .033), point(.47, -.054, .051),
                 point(.89, -.006, .024), point(.54, .046, .052),
                 point(.49, 0, .066)]
        inset_faces = [(i, (i + 1) % 4, 4) for i in range(4)]
        if sign > 0:
            inset_faces = [face[::-1] for face in inset_faces]
        m.mesh(side + " inner ear", inset, inset_faces, c.ear, "head")


def crown(m, species, head_z):
    ivory = "#cfb787"
    horn = "#93744e"
    part = "head" if species == "BIGHORN_SHEEP" else "antlers"
    for sign, side in ((1, "L"), (-1, "R")):
        def points(coords):
            return [(x, sign * y, head_z + z) for x, y, z in coords]

        def branch(label, coords, radii, color=ivory, sides=6):
            m.tube(side + " " + label, points(coords), radii, color, part, sides=sides)

        if species == "MOOSE":
            branch("burr", [(1.02, .12, .14), (.96, .30, .21), (.84, .49, .28)],
                   [.084, .066, .076], horn, 8)
            # Broad, dished palm. A raised centre gives the blade thickness in silhouette.
            rim = [(.88, .39, .245), (1.02, .55, .30), (1.04, .78, .38),
                   (.85, .87, .41), (.56, .90, .42), (.36, .83, .43),
                   (.32, .66, .38), (.48, .55, .30), (.70, .50, .25)]
            verts = points(rim + [(.68, .70, .410), (.68, .70, .27)])
            faces = []
            for i in range(len(rim)):
                j = (i + 1) % len(rim)
                faces.extend([(i, j, 9), (j, i, 10)])
            if sign < 0:
                faces = [face[::-1] for face in faces]
            m.mesh(side + " palmate blade", verts, faces, ivory, part)
            for index, (x, y, z, dx, dy, dz) in enumerate([
                (.98,.64,.34,.19,.05,.12), (.99,.76,.37,.15,.17,.18),
                (.85,.84,.40,.04,.22,.24), (.65,.86,.40,-.03,.24,.22),
                (.48,.82,.40,-.12,.18,.21), (.37,.75,.39,-.18,.11,.17)]):
                branch("palm tine " + str(index), [(x,y,z), (x+dx*.65,y+dy*.65,z+dz*.45),
                                                   (x+dx,y+dy,z+dz)], [.064,.043,.007])
        elif species == "BIGHORN_SHEEP":
            # Thick bosses over the crown sweep back, descend and curl forward again.
            curl = [(1.02,.125,.10),(.96,.22,.24),(.81,.31,.29),
                    (.66,.40,.225),(.58,.465,.10),(.59,.49,-.06),
                    (.69,.49,-.19),(.83,.49,-.22),(.95,.475,-.165),
                    (1.01,.447,-.07),(.985,.423,.005)]
            radii = [.134,.151,.149,.132,.12,.105,.092,.077,.061,.041,.009]
            branch("curled horn", curl, radii, "#bba174", 9)
            for i in (2, 3, 4, 5, 6):
                a, b = curl[i], curl[i + 1]
                p = tuple(a[j] + (b[j]-a[j])*.18 for j in range(3))
                branch("growth ridge " + str(i), [a,p], [radii[i]*1.014,radii[i]*1.03],
                       "#9e815e", 9)
        elif species == "ELK":
            beam = [(1.0,.13,.15),(.96,.23,.30),(.77,.39,.43),(.56,.55,.53),
                    (.29,.62,.67),(.08,.65,.80),(-.11,.64,.94)]
            branch("swept main beam", beam, [.066,.063,.054,.049,.04,.028,.006], horn)
            for i, (origin, tip) in enumerate([
                (beam[1],(1.21,.30,.57)), (beam[2],(.97,.50,.73)),
                (beam[3],(.67,.64,.89)), (beam[4],(.31,.74,1.02)),
                (beam[5],(.10,.74,1.10))]):
                x,y,z=origin; u,v,w=tip
                branch("crown tine " + str(i), [origin,((x+u)/2-.025,(y+v)/2,(z+w)/2),tip],
                       [.04,.026,.006])
        elif species == "MULE_DEER":
            fork=(.74,.47,.46)
            branch("bifurcated beam", [(1,.12,.14),(.92,.31,.28),fork,
                                       (.52,.57,.62),(.39,.65,.83)],
                   [.048,.045,.043,.033,.006], horn)
            branch("front fork", [fork,(.90,.55,.65),(1.01,.62,.80)],[.033,.028,.005])
            branch("front prong", [(.90,.55,.65),(.82,.63,.86)],[.024,.006])
            branch("rear prong", [(.52,.57,.62),(.62,.63,.83)],[.025,.006])
        else:
            beam=[(1,.12,.14),(.89,.30,.28),(.67,.46,.36),(.75,.60,.43),
                  (.96,.62,.48),(1.17,.51,.51)]
            branch("forward curving beam", beam, [.048,.047,.041,.033,.024,.005], horn)
            branch("brow tine", [beam[1],(1.04,.30,.47)],[.028,.006])
            branch("rear tine", [beam[2],(.60,.49,.65)],[.03,.005])
            branch("centre tine", [beam[3],(.77,.66,.75)],[.029,.005])
            branch("front tine", [beam[4],(.98,.65,.69)],[.022,.005])


def build(m, species):
    c = COATS[species]
    moose = species == "MOOSE"
    sheep = species == "BIGHORN_SHEEP"
    elk = species == "ELK"
    m.loft("barrel and withers",
           [(-.99,0,c.hip-.02,.10,.14),(-.82,0,c.hip,c.width*.93,c.depth*.94),
            (-.50,0,c.hip-.02,c.width,c.depth),(-.07,0,c.shoulder-.07,c.width*.95,c.depth*.89),
            (.32,0,c.shoulder,c.width*.99,c.depth*1.07),
            (.56,0,c.shoulder+.035,c.width*.84,c.depth*(1.20 if moose else .97)),
            (.72,0,c.shoulder+.04,c.width*.42,c.depth*.60)],
           c.flank, sides=12)
    m.ellipsoid("belly countershade",(-.10,0,(c.shoulder+c.hip)/2-c.depth*.53),
                (.60,c.width*.84,c.depth*.53),c.belly)
    m.loft("haunch patch", [(-1.002,0,c.hip+.01,.097,.12),(-.91,0,c.hip+.025,c.width*.76,c.depth*.76),
                            (-.78,0,c.hip+.05,c.width*.92,c.depth*.83)], c.rump)
    legs(m,species,c)
    m.loft("mane and nape",[(.34,0,c.shoulder+.03,c.width*.65,c.depth*.85),
                            (.56,0,c.shoulder+.18,c.width*.87,c.depth*.80),
                            (.79,0,c.head-.16,.196 if sheep else .183,.244 if elk else .202),
                            (.96,0,c.head-.04,.134,.151)], c.neck, sides=10)
    z=c.head
    if moose:
        m.tube("throat bell",[(.92,0,z-.09),(.92,0,z-.25),(.88,0,z-.41)],
               [.09,.078,.021],c.neck,"head",sides=8)
    elif elk:
        m.tube("dark mane fringe",[(.70,0,z-.20),(.73,0,z-.35),(.70,0,z-.47)],
               [.172,.105,.045],c.neck,sides=9)
    m.loft("brow and cheeks",[(.87,0,z,.096,.133),(.99,0,z+.012,.171,.187),
                              (1.15,0,z,.170,.157),(1.27,0,z-.042,.123,.124)],
           c.neck if elk else c.flank,"head",sides=10)
    if moose:
        m.loft("overhanging muzzle",[(1.15,0,z+.02,.125,.131),(1.35,0,z-.032,.153,.148),
                                     (1.50,0,z-.103,.153,.114),(1.54,0,z-.138,.099,.070)],
               "#92765d","head")
    else:
        m.loft("muzzle",[(1.14,0,z-.028,.141,.127),(1.29,0,z-.072,.113,.099),
                         (1.41,0,z-.121,.088,.074)], c.flank,"head")
        m.ellipsoid("nose leather",(1.412,0,z-.094),(.060,.083,.049),NOSE,"head")
        m.ellipsoid("pale jaw",(1.29,0,z-.147),(.127,.090,.052),c.belly,"head")
    for sign, side in ((1,"L"),(-1,"R")):
        m.ellipsoid(side+" eyelid",(1.12,sign*.153,z+.063),(.062,.036,.048),
                    "#bda182" if not moose else "#765e44","head",segments=8,rings=4)
        m.ellipsoid(side+" eye",(1.131,sign*.175,z+.072),(.035,.026,.030),EYE,
                    "head",segments=8,rings=4)
        if moose:
            m.ellipsoid(side+" nostril",(1.49,sign*.121,z-.067),(.046,.025,.022),
                        NOSE,"head",segments=8,rings=4)
    ears(m,species,c)
    crown(m,species,z)
    if species in ("MULE_DEER","WHITE_TAILED_DEER"):
        light = species=="WHITE_TAILED_DEER"
        tail=[(-.84,0,c.hip+.14),(-1.,0,c.hip+(.25 if light else .03)),
              (-1.16,0,c.hip+(.39 if light else -.11))]
        m.tube("raised flag" if light else "long tail",tail,
               [.07,.095 if light else .063,.027],"#f4e9d1","tail",sides=8)
        if not light:
            m.tube("black tail tip",[tail[2],(-1.22,0,c.hip-.16)],[.037,.008],
                   "#39332e","tail",sides=7)
    else:
        m.ellipsoid("short tail",(-.94,0,c.hip+.055),(.14,.083,.102),
                    c.rump if not sheep else "#66513b", "tail",segments=8,rings=4)
