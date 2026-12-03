"""Woodland snakes, box turtle and red-backed salamander meshes."""

from math import cos, pi, sin, sqrt


def _section_at(spine, x):
    for left, right in zip(spine, spine[1:]):
        if x <= right[0]:
            weight = max(0, (x - left[0]) / (right[0] - left[0]))
            return tuple(a + (b - a) * weight for a, b in zip(left[1:], right[1:]))
    return spine[-1][1:]


def _skin_patch(m, name, spine, x, arc, half_width, color, part='body', bend=lambda _: 0):
    vertices, faces = [], []
    sides = 12
    for index in range(sides + 1):
        angle = arc[0] + (arc[1] - arc[0]) * index / sides
        width = half_width(angle)
        for edge in (-1, 1):
            along = x + bend(angle) + edge * width
            y, z, radius_y, radius_z = _section_at(spine, along)
            vertices.append((along, y + (radius_y + .008) * sin(angle),
                             z + (radius_z + .008) * cos(angle)))
        if index:
            first = (index - 1) * 2
            faces.append((first, first + 1, first + 3, first + 2))
    m.mesh(name, vertices, faces, color, part)


def _eye_pair(m, x, y, height, color, slit=False, size=.035):
    for side in (-1, 1):
        m.ellipsoid('eye', (x, side * y, height), (size, size * .72, size),
                    color, 'head', segments=8, rings=4)
        m.ellipsoid('pupil', (x + .009, side * (y + size * .52), height + size * .43),
                    (size * (.24 if slit else .51), size * .43, size * .68),
                    '#171718', 'head', segments=6, rings=3)


def _viper_head(m, timber):
    crown = '#9e8354' if timber else '#c07a51'
    jaw = '#d4b889' if timber else '#dfa278'
    center_z = .29 if timber else .22
    m.loft('broad cheekbones and blunt snout', [
        (.91, .012, center_z - .023, .105, .070),
        (1.04, .007, center_z, .198, .107),
        (1.17, 0, center_z + .005, .176, .098),
        (1.31, 0, center_z - .008, .100, .066),
        (1.39, 0, center_z - .022, .057, .038),
    ], crown, 'head', sides=12)
    m.loft('lower jaw', [
        (1.003, 0, center_z - .056, .145, .046),
        (1.165, 0, center_z - .058, .150, .048),
        (1.304, 0, center_z - .051, .088, .033),
        (1.388, 0, center_z - .039, .054, .015),
    ], jaw, 'head')
    for side in (-1, 1):
        m.tube('mouth seam', [(1.07, side * .180, center_z - .026),
               (1.21, side * .151, center_z - .033), (1.348, side * .073, center_z - .035)],
               [.011, .010, .006], '#543627', 'head', sides=5)
        m.ellipsoid('facial pit', (1.302, side * .100, center_z + .005),
                    (.017, .011, .012), '#5f3c2d', 'head', segments=6, rings=3)
        if timber:
            m.tube('dark band behind eye', [(1.177, side * .149, center_z + .062),
                   (1.111, side * .184, center_z + .044), (1.036, side * .179, center_z + .016)],
                   [.023, .029, .014], '#594331', 'head', sides=5)
    _eye_pair(m, 1.217, .137, center_z + .066,
              '#ae8946' if timber else '#bc7844', slit=True, size=.038)


def _timber_rattlesnake(m):
    body = [(-1.29, -.19, .143, .100, .090), (-1.04, -.28, .168, .157, .123),
            (-.76, -.18, .184, .200, .151), (-.47, .087, .190, .216, .160),
            (-.19, .269, .185, .211, .150), (.08, .210, .179, .198, .145),
            (.36, -.036, .165, .173, .127), (.60, -.160, .183, .132, .104),
            (.82, -.090, .216, .117, .087), (1.02, .005, .264, .100, .075)]
    m.loft('heavy S-curved body', body, '#b49a62', sides=16)
    for index, x in enumerate((-1.01, -.70, -.36, -.02, .32, .66)):
        _skin_patch(m, 'broken transverse chevron', body, x, (-1.99, 1.99),
                    lambda t: .047 + .047 * abs(sin(t)),
                    '#514130' if index % 2 else '#5d4730',
                    bend=lambda t: .105 * abs(sin(t)) - .024 * t)
    for x in (-.87, -.53, -.20, .14, .50):
        _skin_patch(m, 'rust midline between bands', body, x, (-.15, .15),
                    lambda _: .052, '#a26846')
    tail = [(-1.78, .053, .176, .050, .053), (-1.61, -.024, .125, .064, .058),
            (-1.45, -.105, .124, .084, .070), body[0]]
    m.loft('black velvet tail', tail, '#3b342c', 'tail', sides=16)
    for x, y, z, size in ((-1.83, .074, .197, .073), (-1.93, .098, .219, .063),
                          (-2.02, .128, .246, .050), (-2.09, .155, .265, .034)):
        m.ellipsoid('interlocking rattle segment', (x, y, z),
                    (size * 1.06, size, size * .81), '#c9ad74', 'tail', (0, .18, -.24),
                    segments=8, rings=4)
    _viper_head(m, timber=True)


def _copperhead(m):
    body = [(-1.24, .158, .121, .085, .074), (-1.03, .227, .146, .133, .107),
            (-.77, .212, .163, .170, .127), (-.46, .047, .171, .190, .137),
            (-.15, -.192, .164, .184, .130), (.11, -.284, .159, .162, .120),
            (.38, -.125, .150, .139, .110), (.62, .077, .158, .114, .090),
            (.82, .088, .177, .091, .076), (1.01, .015, .195, .085, .069)]
    m.loft('tapered pink-tan body', body, '#d4a383', sides=16)
    for index, x in enumerate((-1.12, -.87, -.59, -.30, -.01, .26, .54, .79)):
        _skin_patch(m, 'hourglass saddle', body, x, (-2.10, 2.10),
                    lambda t: .024 + .09 * (min(1, abs(t) / 1.57) ** 1.45),
                    '#8d4c36' if index % 3 else '#9f573d', bend=lambda t: .024 * sin(t))
    tail = [(-1.91, -.112, .091, .010, .012), (-1.75, -.131, .072, .025, .023),
            (-1.55, -.075, .088, .044, .038), (-1.41, .041, .104, .064, .052), body[0]]
    m.loft('slender unsegmented tail', tail, '#865c45', 'tail', sides=16)
    _viper_head(m, timber=False)


def _shell_point(u, v, lift=0):
    return (-.14 + .94 * u, .66 * v, .27 + .66 * sqrt(max(0, 1 - u*u - v*v)) + lift)


def _shell_patch(m, name, corners, color, lift):
    u = sum(point[0] for point in corners) / len(corners)
    v = sum(point[1] for point in corners) / len(corners)
    vertices = [_shell_point(u, v, lift), *(_shell_point(x, y, lift) for x, y in corners)]
    faces = [(0, index + 1, (index + 1) % len(corners) + 1) for index in range(len(corners))]
    m.mesh(name, vertices, faces, color)


def _shell_scute(m, corners, color, seed):
    _shell_patch(m, 'raised scute', corners, color, .028)
    center_x = sum(point[0] for point in corners) / len(corners)
    center_y = sum(point[1] for point in corners) / len(corners)
    for index, (x, y) in enumerate(corners):
        if (index + seed) % 3 == 1:
            continue
        delta_x, delta_y = x - center_x, y - center_y
        _shell_patch(m, 'broken amber shell rays', [
            (center_x + .16 * delta_x, center_y + .16 * delta_y),
            (center_x + .78 * delta_x + .09 * delta_y, center_y + .78 * delta_y - .09 * delta_x),
            (center_x + .56 * delta_x - .11 * delta_y, center_y + .56 * delta_y + .11 * delta_x),
        ], '#d0843c' if (index + seed) % 2 else '#e4a34c', .044)


def _turtle_leg(m, front, side):
    part = 'leg' + ('F' if front else 'H') + ('L' if side > 0 else 'R')
    x = .50 if front else -.66
    knee = (x - .09, side * .55, .142)
    foot = (x + .11, side * .73, .071)
    m.tube('stout scaled limb', [(x, side * .39, .243), knee, foot],
           [.109, .099, .073], '#797254', part, sides=8)
    m.ellipsoid('broad foot', foot, (.145, .103, .061), '#837650', part, (0, 0, side * .22))
    for index in range(4 if not front else 5):
        y = foot[1] + (index - (1.5 if not front else 2)) * .037
        toe = foot[0] + (.153 if index in (1, 2) else .121)
        m.tube('horn claw', [(foot[0] + .063, y, .074), (toe, y + side * .016, .021)],
               [.023, .005], '#c4ab76', part, sides=5)
    m.ellipsoid('warm limb scales', (knee[0], knee[1], knee[2] + .081),
                (.064, .084, .031), '#a98d58', part, segments=8, rings=4)


def _box_turtle(m):
    sectors = 24
    vertices = [_shell_point(0, 0)]
    for radius in (.28, .53, .74, .89, .975, 1):
        vertices.extend(_shell_point(radius * cos(angle * 2 * pi / sectors),
                                     radius * sin(angle * 2 * pi / sectors))
                        for angle in range(sectors))
    faces = [(0, 1 + index, 1 + (index + 1) % sectors) for index in range(sectors)]
    for ring in range(5):
        inner, outer = 1 + ring * sectors, 1 + (ring + 1) * sectors
        for index in range(sectors):
            nxt = (index + 1) % sectors
            faces.append((inner + index, outer + index, outer + nxt, inner + nxt))
    m.mesh('high domed carapace', vertices, faces, '#483c2e')
    m.ellipsoid('gold-brown hinged plastron', (-.14, 0, .227), (.94, .655, .126), '#91764b',
                segments=16, rings=6)
    m.ellipsoid('plastron hinge', (.01, 0, .147), (.032, .532, .049), '#6c5335')
    for index, (left, right) in enumerate(zip((-.91, -.58, -.23, .13, .50), (-.58, -.23, .13, .50, .90))):
        mid = (left + right) / 2
        _shell_scute(m, [(left + .023, -.14), (mid, -.235), (right - .023, -.14),
                         (right - .023, .14), (mid, .235), (left + .023, .14)], '#695038', index)
    for side in (-1, 1):
        for index, (left, right, outer) in enumerate(((-.87, -.50, .60), (-.50, -.12, .81),
                                                       (-.12, .25, .85), (.25, .64, .70), (.64, .88, .49))):
            mid = (left + right) / 2
            points = [(left + .024, side * .22), (mid, side * .25), (right - .026, side * .22),
                      (mid + .14, side * (outer - .105)), (mid, side * outer),
                      (mid - .14, side * (outer - .105))]
            _shell_scute(m, points if side > 0 else points[::-1], '#715238', index + 2)
    for index in range(16):
        theta = index * 2 * pi / 16
        a, b = theta - .175, theta + .175
        points = [(.91*cos(a), .91*sin(a)), (.98*cos(a), .98*sin(a)),
                  (.98*cos(b), .98*sin(b)), (.91*cos(b), .91*sin(b))]
        _shell_patch(m, 'amber rim scute', points, '#a87a47' if index % 2 else '#836242', .025)
    for front in (True, False):
        for side in (-1, 1):
            _turtle_leg(m, front, side)
    m.tube('short pointed tail', [(-.87, .027, .208), (-1.11, .039, .123), (-1.31, .091, .091)],
           [.085, .058, .006], '#857852', 'tail')
    m.loft('creased throat', [(.64, 0, .27, .163, .122), (.86, 0, .249, .131, .103),
                              (1.09, 0, .286, .137, .109)], '#8a7851', 'head')
    m.loft('rounded turtle head and beak', [(.96, 0, .301, .127, .129), (1.12, 0, .322, .159, .132),
           (1.28, 0, .300, .135, .101), (1.36, 0, .269, .081, .063)], '#a59360', 'head')
    m.ellipsoid('curved horn beak', (1.339, 0, .251), (.065, .099, .060), '#645438', 'head', segments=8, rings=4)
    _eye_pair(m, 1.173, .135, .389, '#df833f', size=.035)


def _salamander_leg(m, front, side):
    part = 'leg' + ('F' if front else 'H') + ('L' if side > 0 else 'R')
    x = .61 if front else -.45
    elbow = (x - .18, side * .35, .066)
    foot = (x - .02, side * .50, .037)
    m.tube('splayed little leg', [(x, side * .12, .135), elbow, foot],
           [.073, .055, .040], '#657061', part)
    m.ellipsoid('toe base', foot, (.073, .058, .033), '#798273', part, segments=8, rings=4)
    count = 4 if front else 5
    for index in range(count):
        spread = (index - (count - 1) / 2) / (count - 1)
        m.tube('separate toe', [foot, (foot[0] + .091 + .12 * spread, foot[1] + side * .071, .029),
                                (foot[0] + .13 + .16 * spread, foot[1] + side * (.105 - abs(spread) * .038), .018)],
               [.019, .012, .005], '#929981', part, sides=5)


def _woodland_salamander(m):
    body = [(-.74, .018, .109, .093, .084), (-.55, .012, .139, .142, .105),
            (-.32, 0, .160, .171, .121), (-.04, 0, .167, .176, .130),
            (.24, -.008, .159, .162, .119), (.52, 0, .151, .136, .110),
            (.72, 0, .148, .116, .097), (.98, 0, .151, .104, .088)]
    tail = [(-1.94, -.237, .040, .009, .010), (-1.71, -.192, .054, .026, .025),
            (-1.45, -.073, .068, .045, .037), (-1.17, .054, .087, .060, .052),
            (-.94, .063, .103, .073, .069), body[0]]
    m.loft('long low woodland trunk', body, '#50594f', sides=14)
    m.loft('tapering curved tail', tail, '#50594f', 'tail', sides=14)
    for sections, part in ((body, 'body'), (tail, 'tail')):
        vertices, faces = [], []
        for index, (x, y, z, radius_y, radius_z) in enumerate(sections):
            width = .54 + (index % 3 - 1) * .075
            for angle in (-width, 0, width):
                vertices.append((x, y + (radius_y + .010) * sin(angle),
                                 z + (radius_z + .010) * cos(angle)))
            if index:
                first = (index - 1) * 3
                faces.extend(((first, first + 3, first + 4, first + 1),
                              (first + 1, first + 4, first + 5, first + 2)))
        m.mesh('continuous red-back stripe', vertices, faces, '#ad604a', part)
    for index in range(6):
        _skin_patch(m, 'short rib groove L', body, -.49 + index * .167, (.68, 1.62),
                    lambda _: .013, '#3c4943')
        _skin_patch(m, 'short rib groove R', body, -.49 + index * .167, (-1.62, -.68),
                    lambda _: .013, '#3c4943')
    for front in (True, False):
        for side in (-1, 1):
            _salamander_leg(m, front, side)
    m.loft('low blunt salamander snout', [(.89, 0, .149, .117, .086),
           (1.09, 0, .170, .157, .111), (1.22, 0, .161, .148, .090),
           (1.34, 0, .131, .102, .055)], '#657467', 'head', sides=12)
    m.ellipsoid('paler jaw', (1.218, 0, .113), (.131, .132, .042), '#8c987e', 'head')
    _eye_pair(m, 1.149, .127, .232, '#9c8159', size=.042)


_BUILDERS = {
    'TIMBER_RATTLESNAKE': _timber_rattlesnake,
    'COPPERHEAD': _copperhead,
    'EASTERN_BOX_TURTLE': _box_turtle,
    'WOODLAND_SALAMANDER': _woodland_salamander,
}
SPECIES = tuple(_BUILDERS)


def build(m, species):
    _BUILDERS[species](m)
