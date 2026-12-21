import { HDate, Location, Zmanim } from "@hebcal/core";

// The eruv is in Jackson, NJ. Changing the map viewport must not move sunset.
const jackson = new Location(40.1206, -74.2501, false, "America/New_York");
const timeZone = jackson.getTzid();
const civilDate = new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "long" });
const calendar = new Intl.DateTimeFormat("en-US", { timeZone });

export function publicationDates(instant: Date) {
  // Hebcal reads the host's calendar fields. Supply the New Jersey calendar day
  // explicitly, then compare sunset and publication as absolute instants.
  const {year, month, day} = Object.fromEntries(calendar.formatToParts(instant).map(part => [part.type, Number(part.value)]));
  const date = new HDate(new Date(year, month - 1, day));
  const sunset = new Zmanim(jackson, date, false).sunset();
  return {
    english: civilDate.format(instant),
    hebrew: (instant >= sunset ? date.next() : date).renderGematriya(true),
  };
}
