export type SeatLifecycleState = 'available' | 'held' | 'sold';

export interface SeatLike {
  no: number;
  label?: string;
  state: SeatLifecycleState;
  holdExpiresAt: Date | null;
}

export interface SeatDto {
  no: number;
  label: string;
  state: SeatLifecycleState;
  holdExpiresAt: string | null;
  mine: boolean;
}

export interface SeatStateCounts {
  available: number;
  held: number;
  sold: number;
}

const SEAT_LABEL_FALLBACK = (no: number): string => String(no);

/**
 * Lazy expiry rule (SA-01, SA-04, SA-05): a held seat whose deadline has
 * passed is treated as available at read time.
 */
export function effectiveSeatState(seat: SeatLike, now: Date): SeatLifecycleState {
  if (seat.state === 'sold') {
    return 'sold';
  }
  if (seat.state === 'held') {
    if (seat.holdExpiresAt !== null && seat.holdExpiresAt.getTime() <= now.getTime()) {
      return 'available';
    }
    return 'held';
  }
  return 'available';
}

export function isSeatAvailable(seat: SeatLike, now: Date): boolean {
  return effectiveSeatState(seat, now) === 'available';
}

export function summarizeSeatStates(seats: readonly SeatLike[], now: Date): SeatStateCounts {
  const counts: SeatStateCounts = { available: 0, held: 0, sold: 0 };
  for (const seat of seats) {
    counts[effectiveSeatState(seat, now)] += 1;
  }
  return counts;
}

export function toSeatDtos(seats: readonly SeatLike[], now: Date): SeatDto[] {
  return seats.map((seat) => {
    const state = effectiveSeatState(seat, now);
    return {
      no: seat.no,
      label: seat.label ?? SEAT_LABEL_FALLBACK(seat.no),
      state,
      holdExpiresAt:
        state === 'held' && seat.holdExpiresAt ? seat.holdExpiresAt.toISOString() : null,
      mine: false,
    };
  });
}
