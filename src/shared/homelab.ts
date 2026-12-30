/** Rounds down, so anything short of perfect never reads as 100%. The inner round removes float noise (0.57 * 10,000 is 5699.99…). */
export const percent = (ratio: number) => `${(Math.floor(Math.round(ratio * 1e8) / 1e4) / 100).toFixed(ratio === 1 ? 0 : 2)}%`;
