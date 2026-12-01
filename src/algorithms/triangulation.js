/**
 * @module Triangulation
 */
"use strict";

import Flatten from '../flatten';
import {ray_shoot} from "./ray_shooting";

/**
 * Polygon triangulation by ear clipping.
 *
 * The polygon is made of straight segments and consists of one island face
 * (counterclockwise) and at most one hole face (clockwise). When a hole is
 * present it is connected to the island boundary by a mutually visible
 * "bridge" segment, producing one simple polygon that is triangulated with
 * the ear clipping algorithm.
 *
 * Only vertices already present on the polygon faces are used: no Steiner
 * points are introduced. Degenerate (zero area) ears created where the bridge
 * anchor vertices repeat are discarded, so every returned triangle has a
 * strictly positive area.
 *
 * Arc edges are not supported and make the routine throw.
 *
 * @param {Polygon} polygon - one island face with zero or one hole face
 * @returns {Segment[][]} triangles, each an array of three segments
 */
export function triangulate(polygon) {
    let faces = [...polygon.faces];

    let islandFaces = faces.filter(face => face.orientation() === Flatten.ORIENTATION.CCW);
    let holeFaces = faces.filter(face => face.orientation() === Flatten.ORIENTATION.CW);

    if (islandFaces.length !== 1) {
        throw new Error(
            `triangulate: expected exactly one island face, got ${islandFaces.length}`
        );
    }
    if (holeFaces.length > 1) {
        throw new Error(
            `triangulate: at most one hole face is supported, got ${holeFaces.length}`
        );
    }

    for (let face of faces) {
        for (let edge of face) {
            if (!(edge.shape instanceof Flatten.Segment)) {
                throw new Error("triangulate: only segment (straight edge) polygons are supported");
            }
        }
    }

    let outerRing = islandFaces[0].vertices.map(pt => pt.clone());

    if (holeFaces.length === 0) {
        return earClip(outerRing)
            .filter(tri => triangleArea(tri) > Flatten.DP_TOL)
            .map(pointsToTriangle);
    }

    let holeRing = holeFaces[0].vertices.map(pt => pt.clone());
    let chain = buildBridgeChain(polygon, outerRing, holeRing);

    return earClip(chain)
        .filter(tri => triangleArea(tri) > Flatten.DP_TOL)
        .map(pointsToTriangle);
}

function pointsToTriangle(points) {
    return [
        new Flatten.Segment(points[0], points[1]),
        new Flatten.Segment(points[1], points[2]),
        new Flatten.Segment(points[2], points[0])
    ];
}

/**
 * Signed doubled area of triangle (a, b, c).
 */
function cross(origin, a, b) {
    return (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
}

function triangleArea(points) {
    return Math.abs(cross(points[0], points[1], points[2])) / 2;
}

function pointStrictlyInTriangle(point, a, b, c) {
    return cross(a, b, point) > 0 &&
        cross(b, c, point) > 0 &&
        cross(c, a, point) > 0;
}

function onSegment(point, a, b) {
    if (cross(a, b, point) !== 0) return false;
    return point.x >= Math.min(a.x, b.x) && point.x <= Math.max(a.x, b.x) &&
        point.y >= Math.min(a.y, b.y) && point.y <= Math.max(a.y, b.y);
}

/**
 * Proper (transversal) intersection of two open segments. Endpoint touches
 * and collinear overlap are not proper intersections.
 */
function segmentsProperlyIntersect(p1, p2, q1, q2) {
    let d1 = cross(q1, q2, p1);
    let d2 = cross(q1, q2, p2);
    let d3 = cross(p1, p2, q1);
    let d4 = cross(p1, p2, q2);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
        ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/**
 * Find a mutually visible bridge between the outer ring (CCW) and the hole
 * ring (CW). Returns the anchor indices on each ring.
 */
function findBridge(polygon, outerRing, holeRing) {
    for (let i = 0; i < outerRing.length; i++) {
        let anchor = outerRing[i];
        for (let j = 0; j < holeRing.length; j++) {
            let holeAnchor = holeRing[j];
            if (isVisibleBridge(polygon, anchor, holeAnchor, outerRing, holeRing)) {
                return {outerIndex: i, holeIndex: j};
            }
        }
    }
    throw new Error("triangulate: cannot find a non-degenerate bridge to the hole");
}

function isVisibleBridge(polygon, anchor, holeAnchor, outerRing, holeRing) {
    let rings = [outerRing, holeRing];

    for (let ring of rings) {
        for (let k = 0; k < ring.length; k++) {
            if (segmentsProperlyIntersect(anchor, holeAnchor, ring[k], ring[(k + 1) % ring.length])) {
                return false;
            }
        }
    }

    // No other boundary vertex may lie in the relative interior of the bridge.
    for (let ring of rings) {
        for (let vertex of ring) {
            if (vertex.equalTo(anchor) || vertex.equalTo(holeAnchor)) continue;
            if (onSegment(vertex, anchor, holeAnchor)) return false;
        }
    }

    // The bridge midpoint must be inside the polygon (inside the island and
    // outside every hole); ray_shoot already accounts for hole faces.
    let midpoint = new Flatten.Point(
        (anchor.x + holeAnchor.x) / 2,
        (anchor.y + holeAnchor.y) / 2
    );
    return ray_shoot(polygon, midpoint) === Flatten.INSIDE;
}

/**
 * Build the vertex chain of the simple polygon obtained by cutting the region
 * open along the bridge. Both loops are traced in full so their anchor
 * vertices repeat, and each bridge edge is traversed exactly once.
 *
 * Layout (A = outer anchor, B = hole anchor):
 *   A, outer CCW ..., A, B, hole CW ..., B, A
 * The closing edge back to the first A is implicit.
 */
function buildBridgeChain(polygon, outerRingIn, holeRingIn) {
    let outer = orientRing(outerRingIn, false); // CCW
    let hole = orientRing(holeRingIn, true);    // CW

    let {outerIndex, holeIndex} = findBridge(polygon, outer, hole);
    let anchor = outer[outerIndex];
    let holeAnchor = hole[holeIndex];

    let chain = [];

    for (let k = 0; k < outer.length; k++) {
        chain.push(outer[(outerIndex + k) % outer.length].clone());
    }
    chain.push(anchor.clone());

    chain.push(holeAnchor.clone());
    for (let k = 1; k < hole.length; k++) {
        chain.push(hole[(holeIndex + k) % hole.length].clone());
    }
    chain.push(holeAnchor.clone());
    chain.push(anchor.clone());

    return chain;
}

/**
 * Return a copy of the ring oriented CCW (cw === false) or CW (cw === true).
 * Orientation is read from the shoelace sum: a positive doubled shoelace area
 * means the stored point order is visually counterclockwise. (Note the Face
 * class reports the opposite sign via definiteIntegral; this routine works
 * directly from vertex coordinates.)
 */
function orientRing(ring, cw) {
    let doubled = 0;
    for (let i = 0; i < ring.length; i++) {
        let p = ring[i];
        let q = ring[(i + 1) % ring.length];
        doubled += p.x * q.y - q.x * p.y;
    }
    let isCCW = doubled > 0;
    let wantCCW = !cw;
    let copy = ring.map(pt => pt.clone());
    return isCCW === wantCCW ? copy : copy.reverse();
}

/**
 * Ear clipping of a simple polygon. The chain is treated as a closed loop;
 * repeated bridge anchors are distinct nodes so the topology stays valid.
 * Returns triangles as arrays of three Points, including degenerate ones that
 * the caller filters out.
 */
function earClip(chain) {
    let nodes = chain.map((point, index) => ({index, point, prev: null, next: null}));
    for (let k = 0; k < nodes.length; k++) {
        nodes[k].prev = nodes[(k - 1 + nodes.length) % nodes.length];
        nodes[k].next = nodes[(k + 1) % nodes.length];
    }

    let first = nodes[0];
    let alive = nodes.length;
    let triangles = [];
    let guard = 0;

    while (alive > 3) {
        if (guard++ > 10000) {
            throw new Error("triangulate: ear clipping failed to converge");
        }

        let ear = null;
        let current = first;
        do {
            let a = current.prev.point;
            let b = current.point;
            let c = current.next.point;

            if (cross(a, b, c) > 0) {
                let blocked = false;
                let probe = first;
                do {
                    if (probe !== current.prev && probe !== current && probe !== current.next) {
                        if (pointStrictlyInTriangle(probe.point, a, b, c)) {
                            blocked = true;
                            break;
                        }
                    }
                    probe = probe.next;
                } while (probe !== first);

                if (!blocked) {
                    ear = current;
                    break;
                }
            }
            current = current.next;
        } while (current !== first);

        if (ear === null) {
            throw new Error("triangulate: no ear found; polygon may self-intersect");
        }

        triangles.push([ear.prev.point.clone(), ear.point.clone(), ear.next.point.clone()]);

        ear.prev.next = ear.next;
        ear.next.prev = ear.prev;
        if (first === ear) first = ear.next;
        alive--;
    }

    triangles.push([first.point.clone(), first.next.point.clone(), first.next.next.point.clone()]);
    return triangles;
}

Flatten.triangulate = triangulate;
