import { describe, expect, it } from 'vitest';
import { toE164 } from '../src/util';

describe('toE164', () => {
  it('adds the country code to local numbers', () => {
    expect(toE164('98290 41962')).toBe('+919829041962');
    expect(toE164('098290-41962')).toBe('+919829041962');
    expect(toE164('919829041962')).toBe('+919829041962');
    expect(toE164('(982) 904-1962', '1')).toBe('+19829041962');
  });

  it('keeps a number written with its own country code', () => {
    expect(toE164('+44 20 7946 0958')).toBe('+442079460958');
    expect(toE164('0044 20 7946 0958')).toBe('+442079460958');
  });

  it('refuses what cannot be a phone number', () => {
    expect(toE164('')).toBeNull();
    expect(toE164('12345')).toBeNull();
    expect(toE164('+12')).toBeNull();
    expect(toE164('98290419621234')).toBeNull();
  });
});
