import { createVersusMatch, reduceVersusMatch, resolveVersusMatchup } from './route.ts';

const state = {};
const event = {};
const matchup = {};
// Complete calls present their resolved context and stay clean.
resolveVersusMatchup(matchup);
createVersusMatch(matchup);
export const complete = reduceVersusMatch(state, event, matchup);
// An omitted context is the boundary error (#715): an internal call may not fall back to the stock registry.
export const missingReducerContext = reduceVersusMatch(state, event);
export const missingMatchup = createVersusMatch();
