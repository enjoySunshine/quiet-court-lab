/**
 * Triangulation of the L-shaped plot with a triangular courtyard (hole).
 * Acceptance data come straight from the surveyed stakes:
 *   outer ring area 48, courtyard area 1, paveable ground 47,
 *   exactly 9 triangular light strips whose vertices are surveyed stakes.
 */

import {expect} from 'chai';
import {Point, Polygon, Segment, INSIDE, OUTSIDE} from '../../index';
import {triangulate} from '../../index';
import {ray_shoot} from '../../index';

describe('#Flatten.triangulate - L-shaped plot with triangular courtyard', function () {
    // Outer L boundary, counterclockwise, integer stakes.
    const outer = [
        [0, 0], [10, 0], [10, 3], [6, 3], [6, 6], [0, 6]
    ];
    // Courtyard (hole), a unit triangle embedded in the bottom strip.
    const hole = [
        [2, 1], [4, 1], [3, 2]
    ];

    const standPoints = [[8, 1], [1, 1], [2, 4], [5, 5]];   // must be lit
    const darkPoints = [[3, 1.2], [8, 5]];                   // courtyard + missing corner

    function makePolygon() {
        let polygon = new Polygon();
        polygon.addFace(outer.map(([x, y]) => new Point(x, y)));
        // Hole face must be clockwise; the surveyed stake order is CCW, so reverse it.
        let holeFace = polygon.addFace(hole.map(([x, y]) => new Point(x, y)));
        holeFace.reverse();
        return polygon;
    }

    function triangleArea(segments) {
        let [a, b, c] = segments.map(s => s.start);
        return Math.abs(
            (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)
        ) / 2;
    }

    function pointInTriangleSegments(point, segments) {
        let [a, b, c] = segments.map(s => s.start);
        let cross = (o, p, q) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
        let c1 = cross(a, b, point);
        let c2 = cross(b, c, point);
        let c3 = cross(c, a, point);
        let hasNeg = c1 < 0 || c2 < 0 || c3 < 0;
        let hasPos = c1 > 0 || c2 > 0 || c3 > 0;
        return !(hasNeg && hasPos); // inside or on the triangle
    }

    it('keeps the surveyed areas: outer 48, courtyard 1, ground 47', function () {
        let polygon = makePolygon();
        let island = [...polygon.faces].find(f => f.orientation() === -1);
        let holeFace = [...polygon.faces].find(f => f.orientation() === 1);

        expect(island.area()).to.be.closeTo(48, 48 * 1e-3);
        expect(holeFace.area()).to.be.closeTo(1, 1e-9);
        expect(polygon.area()).to.be.closeTo(47, 47 * 1e-3);
    });

    it('produces exactly nine triangles', function () {
        let triangles = triangulate(makePolygon());
        expect(triangles.length).to.equal(9);
        triangles.forEach(tri => {
            expect(tri.length).to.equal(3);
            tri.forEach(edge => expect(edge).to.be.an.instanceof(Segment));
            expect(triangleArea(tri)).to.be.greaterThan(0);
        });
    });

    it('uses only the surveyed stakes as triangle vertices', function () {
        let stakes = new Set([...outer, ...hole].map(([x, y]) => `${x},${y}`));
        let triangles = triangulate(makePolygon());
        triangles.forEach(tri => {
            tri.forEach(edge => {
                [edge.start, edge.end].forEach(pt => {
                    expect(stakes.has(`${pt.x},${pt.y}`)).to.equal(true);
                });
            });
        });
    });

    it('covers the paveable ground: triangle areas sum to 47', function () {
        let triangles = triangulate(makePolygon());
        let total = triangles.reduce((sum, tri) => sum + triangleArea(tri), 0);
        expect(total).to.be.closeTo(47, 47 * 1e-3);
        expect(makePolygon().area()).to.be.closeTo(total, 47 * 1e-3);
    });

    it('lights every standing point and leaves the courtyard and missing corner dark', function () {
        let polygon = makePolygon();
        let triangles = triangulate(polygon);

        for (let [x, y] of standPoints) {
            let pt = new Point(x, y);
            expect(ray_shoot(polygon, pt)).to.equal(INSIDE);
            expect(triangles.some(tri => pointInTriangleSegments(pt, tri))).to.equal(true);
        }

        for (let [x, y] of darkPoints) {
            let pt = new Point(x, y);
            // (3,1.2) is inside the hole; (8,5) is outside the L entirely.
            expect(triangles.some(tri => pointInTriangleSegments(pt, tri))).to.equal(false);
        }

        // Explicit relation checks that mirror the survey description.
        // (3,1.2) lies in the courtyard hole, so it is OUTSIDE the ground polygon;
        // (8,5) lies in the missing corner, also OUTSIDE.
        expect(ray_shoot(polygon, new Point(3, 1.2))).to.equal(OUTSIDE);
        expect(ray_shoot(polygon, new Point(8, 5))).to.equal(OUTSIDE);
    });

    it('never puts a triangle through the courtyard interior', function () {
        let polygon = makePolygon();
        let holeCenter = new Point(3, 4 / 3); // centroid of the courtyard triangle
        // The courtyard center resolves as OUTSIDE the polygon (it is a hole).
        expect(ray_shoot(polygon, holeCenter)).to.equal(OUTSIDE);

        let triangles = triangulate(polygon);
        triangles.forEach(tri => {
            let [a, b, c] = tri.map(s => s.start);
            let centroid = new Point((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3);
            // Every strip centroid stays INSIDE the island and therefore out of the hole.
            expect(ray_shoot(polygon, centroid)).to.equal(INSIDE);
            expect(pointInTriangleSegments(holeCenter, tri)).to.equal(false);
        });
    });

    it('triangles have disjoint interiors (no overlapping light strips)', function () {
        let triangles = triangulate(makePolygon());
        for (let i = 0; i < triangles.length; i++) {
            for (let j = i + 1; j < triangles.length; j++) {
                let [a, b, c] = triangles[i].map(s => s.start);
                let centroid = new Point((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3);
                // Strict containment: a centroid of one strip inside another is an overlap.
                expect(pointInTriangleSegments(centroid, triangles[j])).to.equal(false);
            }
        }
    });

    it('triangulates a simple polygon without a hole as well', function () {
        let polygon = new Polygon();
        polygon.addFace(outer.map(([x, y]) => new Point(x, y)));
        let triangles = triangulate(polygon);
        let total = triangles.reduce((sum, tri) => sum + triangleArea(tri), 0);
        expect(total).to.be.closeTo(48, 48 * 1e-3);
    });
});
