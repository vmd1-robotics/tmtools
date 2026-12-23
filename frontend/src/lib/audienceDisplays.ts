/** The audience-display names TM's public API accepts (`setAudienceDisplay`), as listed by the
 * `vex-tm-client` library. `RESULTS` is the saved match results screen, `AWARD` shows slides. */
export const AUDIENCE_DISPLAY_MODES = [
  'BLANK',
  'LOGO',
  'INTRO',
  'IN_MATCH',
  'RESULTS',
  'SCHEDULE',
  'RANKINGS',
  'SC_RANKINGS',
  'ALLIANCE_SELECTION',
  'BRACKET',
  'AWARD',
  'INSPECTION',
] as const;
