"""Sculpted Level 2 predators. X is the spine axis, with the nose at +X."""
from math import cos, pi, sin

SPECIES = (
    "GRIZZLY_BEAR", "BLACK_BEAR", "MOUNTAIN_LION", "GRAY_WOLF",
    "CANADA_LYNX", "WOLVERINE", "RED_FOX", "COYOTE",
)

NOSE = "#282422"
EYE = "#241B16"


def pelt(m, name, sections, colors, dorsal_width, part="body", sides=12, flank_band=None):
    """Join a dorsal guard-hair stripe, outer coat and belly along shared edges.

    Each section gives the spine station, center height, width and depth.
    The stripe width varies independently along the back, so the marking follows
    the animal's shoulders and flanks rather than sitting on a separate shell.
    """
    rings = []
    for station, ((x, z, width, height), stripe) in enumerate(zip(sections, dorsal_width)):
        # Angle zero is the crest, increasing toward the left flank.
        flank = (pi - stripe) / (sides // 2 - 1)
        half_angles = [0.0] + [stripe + j * flank for j in range(sides // 2)]
        if flank_band:
            center, half_width = flank_band[station]
            half_angles = [0, stripe, center-half_width, center+half_width, 2.10, 2.65, pi]
        angles = half_angles + [-angle for angle in reversed(half_angles[1:-1])]
        rings.append([(x, width * sin(angle), z + height * cos(angle))
                      for angle in angles])
    vertices = [v for ring in rings for v in ring]
    panels = [[] for _color in colors]
    for i in range(len(rings) - 1):
        for j in range(sides):
            k = (j + 1) % sides
            region = 0 if j in (0, sides - 1) else 2 if sides // 3 <= j < sides - sides // 3 else 1
            if flank_band and j in (2, sides-3):
                region = 3
            a, b = i * sides, (i + 1) * sides
            panels[region].append((a+j, b+j, b+k, a+k))
    panels[1] += [tuple(range(sides)), tuple(reversed(range(len(vertices)-sides, len(vertices))))]
    for label, faces, color in zip(("mantle", "flanks", "underside", "side stripe"), panels, colors):
        # The Blender source and its export only carry vertices used by this panel.
        indices = sorted({index for face in faces for index in face})
        remap = {old: new for new, old in enumerate(indices)}
        m.mesh(name + " " + label, [vertices[i] for i in indices],
               [tuple(remap[i] for i in face) for face in faces], color, part)


def oval(m, name, xyz, radii, color, part="head", segments=9, rings=4):
    m.ellipsoid(name, xyz, radii, color, part, segments=segments, rings=rings)


def eyes(m, x, y, z):
    for side in (-1, 1):
        oval(m, "Eye", (x, side*y, z), (.038, .028, .034), EYE, segments=7, rings=3)


def ears(m, x, y, z, height, width, coat, lining, pointed):
    for side in (-1, 1):
        if pointed:
            base = [(x+.12, side*(y-width), z), (x+.12, side*(y+width), z),
                    (x-.09, side*(y+width*.8), z-.02), (x-.11, side*(y-width*.8), z)]
            tip = (x-.07, side*(y+.035), z+height)
            faces = [(0,1,4),(1,2,4),(2,3,4),(3,0,4),(0,3,2,1)]
            if side < 0:
                faces = [tuple(reversed(face)) for face in faces]
            m.mesh("Outer ear", base+[tip], faces, coat, "head")
            # Front of the rigid ear, inset on the sloping front plane.
            m.mesh("Inner ear", [(x+.111,side*(y-width*.62),z+.024),
                                 (x+.111,side*(y+width*.62),z+.024),
                                 (x-.005,side*(y+.022),z+height*.62)],
                   [(0,1,2) if side>0 else (0,2,1)], lining, "head")
        else:
            oval(m, "Round ear", (x,side*y,z), (.097,width,height), coat)
            oval(m, "Inner ear", (x+.057,side*y,z+.018), (.048,width*.67,height*.68), lining)


def legs(m, xs, ys, tops, upper, lower, paw, leg_color, foot_color, claws=False, feline=False):
    for front in (True, False):
        i = 0 if front else 1
        for side in (1,-1):
            group = "leg" + ("F" if front else "H") + ("L" if side>0 else "R")
            x, y, z = xs[i], ys[i]*side, tops[i]
            # The hind stifle points forward; the hock folds back below it.
            knee = x + (-.095 if front else .16)
            ankle = x + (.015 if front else -.09)
            m.tube("Foreleg" if front else "Haunch",
                   [(x,y,z),(knee,y*1.03,z*.55),(ankle,y*1.07,z*.25),(ankle+.025,y*1.09,.09)],
                   [upper[i],upper[i]*.82,lower[i],lower[i]*.78], leg_color, group, sides=8)
            px, py = ankle+.075,y*1.09
            oval(m, "Paw", (px,py,.083), (paw[0],paw[1],.084), foot_color, group, 8, 3)
            if claws:
                for digit in (-1,0,1):
                    dx=px+paw[0]*(1.03-.13*abs(digit))
                    dy=py+digit*paw[1]*.47
                    m.tube("Claw",[(dx-.045,dy,.079),(dx+.021,dy,.073),(dx+.047,dy,.044)],
                           [.020,.014,.003], "#BEAD93",group,5)
            elif feline:
                for toe in (-1,1):
                    oval(m,"Toe", (px+paw[0]*.61,py+toe*paw[1]*.41,.063),
                         (paw[0]*.47,paw[1]*.47,.054),foot_color,group,7,3)


def bear(m, grizzly):
    if grizzly:
        coat, mantle, belly, legs_color, buff = "#825536","#A9845F","#59402F","#64452F","#B4936B"
        # High scapular hump, a dip behind it and short, rounded croup.
        sections=[(-1.03,.65,.11,.16),(-.87,.67,.43,.41),(-.64,.69,.53,.49),
                  (-.27,.69,.57,.48),(.04,.74,.59,.55),(.33,.83,.55,.66),
                  (.54,.85,.43,.62),(.76,.89,.33,.38),(.93,.92,.265,.25)]
        stripe=[.55,.60,.55,.46,.64,.94,.96,.70,.46]
        head_z,ear_h,ear_y=.96,.096,.20
    else:
        coat, mantle, belly, legs_color, buff = "#353632","#4D4D44","#282925","#30302D","#A88760"
        sections=[(-1.0,.66,.105,.13),(-.84,.70,.36,.39),(-.58,.75,.48,.47),
                  (-.24,.73,.48,.44),(.15,.72,.46,.43),(.45,.76,.405,.45),
                  (.70,.85,.29,.32),(.91,.94,.23,.22)]
        stripe=[.4,.48,.61,.55,.47,.42,.34,.30]
        head_z,ear_h,ear_y=1.01,.145,.182
    pelt(m, "Torso", sections, (mantle,coat,belly),stripe)
    oval(m,"Tail nub",(-.972,0,.70),(.135,.105,.10),coat,"tail")
    width=.292 if grizzly else .240
    h=head_z
    m.loft("Skull",[(.70,0,h-.025,.22,.23),(.89,0,h+.02,width,.253),
                    (1.055,0,h+.01,width,.23),(1.17,0,h-.020,width*.79,.168),
                    (1.26,0,h-.045,.130,.117)],coat,"head",12)
    m.loft("Muzzle",[(1.09,0,h-.064,.183,.152),(1.21,0,h-.087,.167,.117),
                     (1.39,0,h-.103,.111,.082),(1.427,0,h-.095,.076,.055)],buff,"head",10)
    oval(m,"Nose leather",(1.403,0,h-.042),(.078,.128,.059),NOSE)
    ears(m,.877,ear_y,h+.206,ear_h,.104,coat,"#564133" if grizzly else "#51443D",False)
    eyes(m,1.141,width*.79,h+.085)
    if grizzly:
        # Pale brow ridges accent the concave forehead and heavier shoulders.
        for s in (-1,1):
            oval(m,"Brow",(1.089,s*.181,h+.117),(.088,.064,.040),buff)
    legs(m,(.44,-.62),(.355,.331),(.83,.75),
         (.199,.224) if grizzly else (.156,.193),(.112,.112),
         (.185,.130) if grizzly else (.151,.108),legs_color,belly,claws=grizzly)


def canid(m, species):
    # Coat, dorsal saddle, underside/ruff, leg, ear back, tail tip.
    colors={
        "GRAY_WOLF":("#8F9186","#626A64","#CBC7AB","#A5A48E","#636A62","#545A55"),
        "COYOTE":("#AA9069","#80765C","#D6C4A0","#B8996F","#9F7452","#554D40"),
        "RED_FOX":("#BF6333","#D57D3E","#EFE1C6","#54433A","#533E34","#EEE1CB"),
    }
    coat,mantle,cream,stocking,earback,tip=colors[species]
    wolf=species=="GRAY_WOLF"; fox=species=="RED_FOX"
    shoulder=.94 if wolf else .83 if fox else .90
    width=.39 if wolf else .29 if fox else .305
    sections=[(-.96,shoulder-.10,.09,.12),(-.76,shoulder-.10,width*.94,.27),
              (-.38,shoulder-.08,width,.30),(-.03,shoulder-.06,width*.94,.29),
              (.27,shoulder-.01,width,.36),(.50,shoulder+.035,width*1.04,.38 if wolf else .31),
              (.70,shoulder+.115,width*.74,.27),(.85,shoulder+.19,width*.60,.202)]
    pelt(m,"Saddle",sections,(mantle,coat,cream),[.40,.58,.72,.76,.63,.58,.42,.38])
    z=shoulder+.19
    sections=[(.71,z-.045,.17,.205),(.85,z,.225,.23),(.98,z+.04,.232 if wolf else .196,.202),
              (1.10,z+.02,.189 if wolf else .152,.142),(1.21,z-.005,.133,.106),
              (1.39 if wolf else 1.43,z-.028,.074,.062)]
    pelt(m,"Mask",sections,(mantle,coat,cream),[.6,.52,.60,.64,.5,.4],"head",10)
    oval(m,"Nose leather",(sections[-1][0],0,z),(.064,.083,.054),NOSE)
    ears(m,.88,.152,z+.168,.24 if wolf else .30 if fox else .318,
         .087 if wolf else .079,earback,"#C4A98C",True)
    eyes(m,1.078,.153 if wolf else .14,z+.080)
    for s in (-1,1):
        # Ruff sweeps away from jaw so the slim muzzle shows in the overhead view.
        m.tube("Cheek ruff",[(.95,s*.135,z-.05),(.84,s*.19,z-.05),(.71,s*(.30 if wolf else .245),z-.15)],
               [.132,.128,.012],cream,"head",6)
    legs(m,(.40,-.64),(width*.75,width*.72),(shoulder-.02,shoulder-.06),
         (.116 if wolf else .09,.14 if wolf else .112),(.060,.058),
         (.128 if wolf else .10,.084 if wolf else .067),stocking,stocking)
    tail=[(-.79,0,shoulder-.01),(-1.02,.045,shoulder-.14),(-1.26,.105,shoulder-.28),
          (-1.45 if fox else -1.50,.16,shoulder-.38),(-1.76 if fox else -1.67,.18,shoulder-.36)]
    broad=.173 if fox else .125 if wolf else .095
    m.tube("Brush",tail[:4],[.092,broad,broad*1.1,broad*.67],coat,"tail",9)
    m.tube("Brush tip",tail[3:],[broad*.67,.016],tip,"tail",9)


def feline(m, lynx):
    coat,mantle,cream=(("#A79980","#837968","#D9D0B6") if lynx else ("#BA8C5E","#A27750","#DFC7A1"))
    z=.83 if lynx else .72
    sections=[(-.99,z,.09,.14),(-.82,z+.025,.304,.32),(-.60,z+.032,.376,.354),
              (-.29,z-.01,.334,.298),(.02,z-.04,.31,.273),(.31,z+.015,.346,.335),
              (.54,z+.05,.32,.341),(.76,z+.075,.23,.239),(.89,z+.105,.167,.172)]
    pelt(m,"Spine",sections,(mantle,coat,cream),[.4,.5,.53,.51,.47,.49,.48,.46,.4])
    hz=z+.186
    m.loft("Skull",[(.76,0,hz-.03,.16,.19),(.92,0,hz+.02,.236,.221),
                     (1.06,0,hz+.025,.244,.204),(1.18,0,hz-.005,.177,.153),
                     (1.27,0,hz-.045,.122,.094)],coat,"head",10)
    for s in (-1,1):
        oval(m,"Whisker pad",(1.213,s*.069,hz-.056),(.108,.091,.081),cream)
        if lynx:
            m.tube("Facial ruff",[(1.02,s*.16,hz-.01),(.94,s*.235,hz-.04),(.77,s*.324,hz-.15)],
                   [.11,.108,.012],cream,"head",6)
    oval(m,"Nose leather",(1.298,0,hz-.01),(.047,.070,.043),"#4C3932")
    ears(m,.91,.152,hz+.16,.19 if lynx else .115,.09,
         "#564D42" if lynx else "#76604F",cream,lynx)
    if lynx:
        for s in (-1,1):
            m.tube("Ear pencil",[(.86,s*.179,hz+.298),(.84,s*.188,hz+.394),(.816,s*.202,hz+.482)],
                   [.031,.018,.002],"#322F2B","head",5)
            for n,(px,py,pz) in enumerate([(-.69,.25,.224),(-.42,.28,.174),(.18,.25,.186),(.39,.26,.213)]):
                oval(m,"Flank spot", (px,s*py,z+pz), (.059,.047,.037), "#6A6356","body",7,3)
    eyes(m,1.131,.174,hz+.081)
    leg=coat if lynx else mantle
    legs(m,(.43,-.64),(.256,.254),(z,z+.02),(.132,.159),(.084,.077) if lynx else (.069,.064),
         (.15,.123) if lynx else (.124,.091),leg,cream if lynx else coat,feline=True)
    tail=[(-.88,0,z+.05),(-1.04,.04,z-.02),(-1.19,.09,z+.03)] if lynx else [
        (-.87,0,z+.10),(-1.08,.02,z-.04),(-1.33,.10,z-.20),
        (-1.60,.20,z-.23),(-1.84,.30,z-.14),(-1.99,.31,z)]
    radii=[.087,.087,.049] if lynx else [.091,.09,.082,.073,.064,.031]
    m.tube("Tail",tail[:-1],radii[:-1],coat,"tail",8)
    m.tube("Tail tip",tail[-2:],radii[-2:],"#4B4338","tail",8)


def wolverine(m):
    coat,mantle,belly="#65442D","#4D382C","#4B352B"
    sections=[(-1.03,.59,.10,.12),(-.86,.62,.316,.285),(-.59,.65,.38,.355),
              (-.22,.66,.402,.35),(.16,.66,.41,.355),(.47,.73,.37,.381),
              (.69,.72,.30,.27),(.86,.74,.226,.209)]
    # The wolverine's pale band is built into the hide. It dips at the ribs
    # and climbs the rump, tapering as it reaches the mane and tail.
    band=[(.76,.055),(1.00,.105),(1.18,.159),(1.38,.176),
          (1.40,.161),(1.19,.148),(.98,.11),(.79,.051)]
    pelt(m,"Heavy back",sections,(mantle,coat,belly,"#B38D59"),
         [.4,.53,.61,.70,.69,.59,.49,.41],flank_band=band)
    m.loft("Broad head",[(.73,0,.75,.17,.195),(.89,0,.78,.254,.212),
           (1.06,0,.78,.243,.192),(1.21,0,.724,.157,.134),(1.335,0,.707,.093,.086)],coat,"head",10)
    oval(m,"Pale forehead",(.973,0,.891),(.175,.187,.122),"#A88355")
    ears(m,.89,.185,.93,.095,.09,mantle,"#8C7154",False)
    eyes(m,1.116,.182,.834)
    oval(m,"Nose leather",(1.337,0,.742),(.064,.10,.055),NOSE)
    legs(m,(.44,-.66),(.29,.285),(.69,.62),(.138,.155),(.083,.083),(.155,.103),belly,belly)
    m.tube("Bushy tail",[(-.84,0,.68),(-1.05,.05,.63),(-1.31,.13,.57),(-1.48,.18,.59)],
           [.12,.159,.15,.042],mantle,"tail",9)


def build(m, species):
    if species in ("GRIZZLY_BEAR", "BLACK_BEAR"):
        bear(m, species == "GRIZZLY_BEAR")
    elif species in ("GRAY_WOLF", "RED_FOX", "COYOTE"):
        canid(m, species)
    elif species in ("CANADA_LYNX", "MOUNTAIN_LION"):
        feline(m, species == "CANADA_LYNX")
    elif species == "WOLVERINE":
        wolverine(m)
    else:
        raise ValueError(species)
