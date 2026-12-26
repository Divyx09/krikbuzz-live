export const PREDICTION_BUCKETS = ["0-5", "6-10", "11+"];

export function bucketForRuns(runs) {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = bucketForRuns(actualRuns);
  const predictedIdx = PREDICTION_BUCKETS.indexOf(predictedBucket);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);

  if (predictedIdx === -1 || actualIdx === -1) return 0;
  const distance = Math.abs(predictedIdx - actualIdx);
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}

/**
 * Returns true if predicting `(innings, overNo)` is no longer allowed.
 * - Any earlier innings is locked.
 * - In the active innings, an over locks as soon as its first ball (legal or extra) is bowled
 *   or once play has progressed past it.
 */
export function isOverLocked({
  currentInnings,
  inningsBalls,
  innings,
  overNo,
}) {
  if (currentInnings > innings) return true;
  if (currentInnings < innings) return false;

  const hasBallInOver = inningsBalls.some((b) => b.over_no === overNo);
  if (hasBallInOver) return true;

  const legalBalls = inningsBalls.filter((b) => b.is_legal).length;
  const currentOverNo = Math.floor(legalBalls / 6);
  return currentOverNo > overNo;
}

export function getNextOpenOver({ currentInnings, inningsBalls, maxOvers = 20 }) {
  const legalBalls = inningsBalls.filter((b) => b.is_legal).length;
  const currentOverNo = Math.floor(legalBalls / 6);

  for (let over = currentOverNo; over < maxOvers; over += 1) {
    if (
      !isOverLocked({
        currentInnings,
        inningsBalls,
        innings: currentInnings,
        overNo: over,
      })
    ) {
      return over;
    }
  }
  return null;
}
