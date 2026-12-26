#!/usr/bin/env python3
"""Generate scene-lab/src/fight/angelika-whip.ts from the pinned whip-v1 handoff (#1185)."""

from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
HANDOFF = ROOT / 'handoff/fighters/angelika/whip-v1'
TARGET = ROOT / 'scene-lab/src/fight/angelika-whip.ts'

paths = json.loads((HANDOFF / 'whip-paths.json').read_text())
timeline = json.loads((HANDOFF / 'timeline.json').read_text())
registration = json.loads((HANDOFF / 'registration.json').read_text())

HANDLE_PX = 11.0


def num(value: float) -> str:
    text = repr(round(float(value), 6))
    return text


def pair(point) -> str:
    return f'[{num(point[0])}, {num(point[1])}]'


def concept_block(name: str) -> str:
    steps = paths['paths'][name]
    crack = next(i for i, step in enumerate(timeline[name]) if step['step']['shape'] == 'hit')
    lines = []
    for index, step in enumerate(steps):
        if step is None:
            lines.append('    null,')
            continue
        axis = step['handleAxis']
        lash = step.get('lashRelativeToGrip')
        if lash:
            start = lash[0]
            expected = (axis[0] * HANDLE_PX, axis[1] * HANDLE_PX)
            if math.dist(start, expected) > 0.02:
                raise SystemExit(f'{name}[{index}]: lash does not start at the handle end')
            arc = sum(math.dist(lash[k], lash[k + 1]) for k in range(len(lash) - 1))
            if abs(arc - paths['lashLengthInPreviewPixels']) > 0.05:
                raise SystemExit(f'{name}[{index}]: lash arc {arc} is not the fixed length')
            body = '[' + ', '.join(pair(p) for p in lash) + ']'
        else:
            body = 'null'
        lines.append('    {')
        lines.append(f'      handleAxis: {pair(axis)},')
        lines.append(f'      lash: {body},')
        lines.append('    },')
    joined = '\n'.join(lines)
    return (
        f"  {name}: {{\n"
        f"    crackStep: {crack},\n"
        f"    steps: [\n{joined}\n    ],\n"
        f"  }},\n"
    )


def grips_block(keys) -> str:
    lines = []
    for key in keys:
        grip = registration['frames'][key].get('grip')
        lines.append(f"      {pair(grip) if grip else 'null'},")
    return '\n'.join(lines)


body = f"""import {{ ANGELIKA_STAND_CURVE, ANGELIKA_X_SCALE, angelikaCurveInverse, scaleAngelikaHeight, type AngelikaSegmentFamily }} from './fighter-scale.ts';
import type {{ SpriteCategory }} from './sprite-sets.ts';

/**
 * Reusable whip path representation for Angelika's approved whip normals
 * (`handoff/fighters/angelika/whip-v1`, #1185).
 *
 * The handoff stores every whip step as a handle direction and a lash polyline
 * relative to the acting hand, authored in match-camera preview pixels. This
 * module keeps that authored data verbatim and converts it once into calibrated
 * world units around the registered handle anchor, so the handle anchor, the
 * relative path, the facing transform and the tip cue stay common to every whip
 * move that registers a clip here.
 *
 * The simulation owns the active contact geometry and timing
 * (`combat-data.json` `moves.angelikaOverheadCrack`, `moves.angelikaLashBackhand`);
 * the renderer only displays the path this module resolves.
 */

/** Preview pixels per world unit of the match-camera reference (`whip-paths.json` `previewPixelsPerWorldUnit`). */
export const WHIP_PREVIEW_PIXELS_PER_WORLD_UNIT = {num(paths['previewPixelsPerWorldUnit'])};
/** Fixed lash arc length in preview pixels; every authored polyline measures exactly this. */
export const WHIP_LASH_LENGTH_PX = {num(paths['lashLengthInPreviewPixels'])};
/** Handle length in preview pixels: every authored lash polyline starts exactly at the handle end. */
export const WHIP_HANDLE_LENGTH_PX = {num(HANDLE_PX)};
/** World units per preview pixel. */
export const WHIP_WORLD_UNITS_PER_PREVIEW_PIXEL = 1 / WHIP_PREVIEW_PIXELS_PER_WORLD_UNIT;
/** Fixed lash arc length in calibrated world units. */
export const WHIP_LASH_LENGTH_WU = WHIP_LASH_LENGTH_PX * WHIP_WORLD_UNITS_PER_PREVIEW_PIXEL;

/** The approved whip concepts of the pinned package. */
export type WhipConcept = 'overhead' | 'backhand';

/** One authored whip step in preview pixels, relative to the acting hand, with the image y axis pointing down. */
export interface WhipStepPath {{
  /** Unit direction of the handle from the grip. */
  readonly handleAxis: readonly [number, number];
  /** Lash polyline from the handle end to the tip; `null` while the lash is coiled out of sight. */
  readonly lash: readonly (readonly [number, number])[] | null;
}}

/** The authored path of one whip concept: one entry per preview timeline step. */
export interface WhipPath {{
  /** Index of the step whose crack is the authored contact beat. */
  readonly crackStep: number;
  readonly steps: readonly (WhipStepPath | null)[];
}}

/** The approved whip paths of the pinned `whip-v1` package, verbatim. */
export const WHIP_PATHS: Readonly<Record<WhipConcept, WhipPath>> = {{
{concept_block('overhead')}{concept_block('backhand')}}};

/** One registered whip clip: which concept each catalog cel draws and where its handle anchor sits. */
export interface WhipClip {{
  /** Registered clip set that owns the drawings and their handle anchors. */
  readonly set: SpriteCategory;
  readonly concept: WhipConcept;
  /** Whip step drawn by each catalog cel; `null` draws no whip (stance return). */
  readonly celSteps: readonly (number | null)[];
  /** Handle anchor of each registered drawing in that drawing's own source pixels; `null` for reused stance cels. */
  readonly grips: readonly (readonly [number, number] | null)[];
}}

/**
 * Registered whip clips. `angelikaOverheadCrack` (#1185) and `angelikaLashBackhand`
 * (#1186) map their seven catalog cels onto approved timeline steps 1..7; the
 * trailing stance cel draws no whip, exactly as the approved preview does.
 */
export const WHIP_CLIPS: Readonly<Record<string, WhipClip>> = {{
  angelikaOverheadCrack: {{
    set: 'angelikaOverheadCrack',
    concept: 'overhead',
    celSteps: [1, 2, 3, 4, 5, 6, null],
    grips: [
{grips_block(('idle-a', 'a-load', 'a-strike', 'b-load'))}
    ],
  }},
  angelikaLashBackhand: {{
    set: 'angelikaLashBackhand',
    concept: 'backhand',
    celSteps: [1, 2, 3, 4, 5, 6, null],
    grips: [
{grips_block(('idle-a', 'b-load', 'b-back', 'b-strike'))}
    ],
  }},
}};

/** One whip step resolved into calibrated world units relative to the handle anchor, `[forward, up]`. */
export interface WhipWorldStep {{
  /** End of the handle, where the lash starts. */
  readonly handleEnd: readonly [number, number];
  /** Lash polyline from the handle end to the tip; empty while the lash is coiled out of sight. */
  readonly lash: readonly (readonly [number, number])[];
  /** Lash tip; equals the last lash point, or the handle end while the lash is coiled. */
  readonly tip: readonly [number, number];
}}

function toWorld(point: readonly [number, number]): readonly [number, number] {{
  return [point[0] * WHIP_WORLD_UNITS_PER_PREVIEW_PIXEL, -point[1] * WHIP_WORLD_UNITS_PER_PREVIEW_PIXEL];
}}

/** One authored step in calibrated world units relative to the handle anchor. */
export function whipWorldStep(step: WhipStepPath): WhipWorldStep {{
  const handleEnd = toWorld([step.handleAxis[0] * WHIP_HANDLE_LENGTH_PX, step.handleAxis[1] * WHIP_HANDLE_LENGTH_PX]);
  const lash = step.lash ? step.lash.map(toWorld) : [];
  return {{ handleEnd, lash, tip: lash.length > 0 ? lash[lash.length - 1]! : handleEnd }};
}}

/**
 * Handle anchor of one registered drawing in calibrated world units relative to
 * the model root: the same horizontal multiplier and segment-aware vertical map
 * every Angelika hurt envelope and strike zone runs through.
 */
export function whipGripWorld(
  frame: {{ readonly anchorX: number; readonly anchorY: number; readonly scale: number }},
  grip: readonly [number, number],
  family: AngelikaSegmentFamily = 'stand',
): readonly [number, number] {{
  const u = (frame.anchorY - grip[1]) * frame.scale;
  return [(grip[0] - frame.anchorX) * frame.scale * ANGELIKA_X_SCALE, scaleAngelikaHeight(u, family)];
}}

/** One whip drawing of a live action in calibrated world units relative to the model root. */
export interface WhipDraw {{
  /** Handle anchor (the closed acting hand). */
  readonly grip: readonly [number, number];
  /** Handle end and lash polyline, absolute from the model root. */
  readonly handleEnd: readonly [number, number];
  readonly lash: readonly (readonly [number, number])[];
  readonly tip: readonly [number, number];
  /** Whether this step is the authored crack beat that carries the tip cue. */
  readonly crack: boolean;
}}

/**
 * The whip drawing of one catalog cel of a registered whip move, or `null` when
 * that cel draws no whip. `pose` is the cel's registered clip drawing and
 * `frame` its raw manifest registration.
 */
export function whipDraw(
  kind: string,
  celIndex: number,
  pose: number,
  frame: {{ readonly anchorX: number; readonly anchorY: number; readonly scale: number }},
): WhipDraw | null {{
  const clip = WHIP_CLIPS[kind];
  if (!clip) return null;
  const stepIndex = clip.celSteps[celIndex];
  const gripSource = clip.grips[pose];
  if (stepIndex === undefined || stepIndex === null || !gripSource) return null;
  const path = WHIP_PATHS[clip.concept];
  const step = path.steps[stepIndex];
  if (!step) return null;
  const grip = whipGripWorld(frame, gripSource);
  const world = whipWorldStep(step);
  const offset = (point: readonly [number, number]): readonly [number, number] => [grip[0] + point[0], grip[1] + point[1]];
  return {{
    grip,
    handleEnd: offset(world.handleEnd),
    lash: world.lash.map(offset),
    tip: offset(world.tip),
    crack: stepIndex === path.crackStep,
  }};
}}

/**
 * Authored raw (uncalibrated) contact zone of one whip step's tip region, for
 * `combat-data.json`: the last quarter of the lash arc plus a small pad, mapped
 * back through the inverse of the runtime calibration. Returns `null` for a step
 * without a lash.
 */
export function whipTipZoneRaw(
  concept: WhipConcept,
  stepIndex: number,
  grip: readonly [number, number],
  pad = 12,
): {{ left: number; bottom: number; right: number; top: number }} | null {{
  const step = WHIP_PATHS[concept].steps[stepIndex];
  if (!step?.lash) return null;
  const lash = step.lash.map(toWorld);
  const arc = [0];
  for (let i = 1; i < lash.length; i++) arc.push(arc[i - 1]! + Math.hypot(lash[i]![0] - lash[i - 1]![0], lash[i]![1] - lash[i - 1]![1]));
  const cut = arc[arc.length - 1]! * 0.75;
  const outer = lash.filter((_, i) => arc[i]! >= cut);
  if (outer.length === 0) return null;
  const left = grip[0] + Math.min(...outer.map(p => p[0])) - pad;
  const right = grip[0] + Math.max(...outer.map(p => p[0])) + pad;
  const bottom = grip[1] + Math.min(...outer.map(p => p[1])) - pad;
  const top = grip[1] + Math.max(...outer.map(p => p[1])) + pad;
  return {{
    left: left / ANGELIKA_X_SCALE,
    bottom: angelikaCurveInverse(ANGELIKA_STAND_CURVE, bottom),
    right: right / ANGELIKA_X_SCALE,
    top: angelikaCurveInverse(ANGELIKA_STAND_CURVE, top),
  }};
}}
"""

TARGET.write_text(body)
print(f'wrote {TARGET.relative_to(ROOT)} ({len(body)} bytes)')
