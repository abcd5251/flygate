/** "3h 10m" for 190 minutes. Offers themselves come from the agent's Duffel search (#33). */
export function formatDuration(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
