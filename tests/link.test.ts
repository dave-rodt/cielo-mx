import { describe, it, expect } from 'vitest';
import { callsignsFor, parseSeat, parseShareLink, shareLinkFor } from '../src/alongside/link';

describe('share link and flight numbers', () => {
  it('reads ICAO callsigns and IATA flight numbers', () => {
    expect(callsignsFor('VOI1234')).toEqual(['VOI1234']);
    expect(callsignsFor('voi 1234')).toEqual(['VOI1234']);
    expect(callsignsFor('Y4 1234')).toEqual(['VOI1234']);
    expect(callsignsFor('y41234')).toEqual(['VOI1234']);
    expect(callsignsFor('AM 0258')).toEqual(['AMX258', 'SLI258']);
    expect(callsignsFor('VB1248')).toEqual(['VIV1248']);
    expect(callsignsFor('5D 866')).toEqual(['SLI866']);
  });
  it('rejects things that are not flight numbers', () => {
    expect(callsignsFor('hello')).toBeNull();
    expect(callsignsFor('ZZ 123')).toBeNull(); // unknown IATA code
    expect(callsignsFor('12345')).toBeNull();
  });
  it('reads seats; A and F are windows', () => {
    expect(parseSeat('23A')).toEqual({ row: 23, letter: 'A', window: 'left' });
    expect(parseSeat('7f')).toEqual({ row: 7, letter: 'F', window: 'right' });
    expect(parseSeat('12C')?.window).toBeNull();
    expect(parseSeat('23G')).toBeNull(); expect(parseSeat('0A')).toBeNull(); expect(parseSeat(null)).toBeNull();
  });
  it('round-trips a link', () => {
    const url = shareLinkFor('https://dave-rodt.github.io/cielo-mx/?x=1', 'Y4 1234', '23a');
    expect(url).toBe('https://dave-rodt.github.io/cielo-mx/?flight=Y41234&seat=23A');
    const l = parseShareLink(new URL(url).search)!;
    expect(l.callsigns).toEqual(['VOI1234']); expect(l.seat?.window).toBe('left');
    expect(parseShareLink('?seat=1A')).toBeNull();
    expect(parseShareLink(new URL(shareLinkFor('https://x.test/', 'Y4 1407', '', '9:05')).search)!.takeoff).toBe('09:05');
    expect(parseShareLink('?flight=Y41407&dep=25:00')!.takeoff).toBe('');
  });
});
