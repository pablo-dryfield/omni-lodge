import {defaultPublicationCaption,publicationDate,publicationSchedule} from './publisherPresentation';
test('company time is preserved independently of the browser local offset',()=>{
  expect(publicationSchedule(new Date(2026,11,30,19,30), 'Europe/Warsaw')).toBe('2026-12-30T18:30:00.000Z');
  expect(publicationDate('2026-12-30T18:30:00Z','Europe/Warsaw')).toContain('19:30');
  expect(publicationSchedule(new Date(2027,6,1,19,30), 'Europe/Warsaw')).toBe('2027-07-01T17:30:00.000Z');
  expect(()=>publicationSchedule(null,'Europe/Warsaw')).toThrow(/Choose/);
});
test('caption defaults add distinct hashtags without duplicating existing caption tags',()=>{
  expect(defaultPublicationCaption('Tonight #Krakow',['krakow','#nightlife','nightlife',''])).toBe('Tonight #Krakow\n\n#nightlife');
});
