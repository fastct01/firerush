/**
 * How the player steers, for the text that names the controls. On a touch screen there is no
 * keyboard and no joystick: a thumb dragged in the lower left walks, and a touch on the right half
 * of the screen works or fights (as E does). The story and the reminders read this to say so; the
 * HUD sets it once, when it starts.
 */
export const CONTROLS = { touch: false };

/** Where to touch to work or fight, as the text says it. */
export const ACT_TOUCH = 'touch the right side of the screen';
