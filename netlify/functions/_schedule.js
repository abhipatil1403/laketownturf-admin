const defaults = require('../../src/defaultSchedule.json');

function scheduledSlot(settings, date, startTime) {
  const day = new Date(date).getUTCDay();
  const special = settings?.dateOverrides?.[date];
  if (!special && (settings?.closedDays ?? [1]).includes(day)) return null;
  if (settings?.maintenanceMode && (!settings.maintenanceStartDate || !settings.maintenanceEndDate ||
      (date >= settings.maintenanceStartDate && date <= settings.maintenanceEndDate))) return null;
  const schedule = settings?.schedule ?? defaults;
  const ranges = special?.slots ?? schedule.days?.[day] ?? [];
  const valid = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  const entry = ranges.find(r => r.start === startTime);
  if (!entry || !valid(entry.start) || !valid(entry.end) || entry.end <= entry.start ||
      ranges.some(r => r !== entry && r.start < entry.end && r.end > entry.start)) return null;
  return {date, startTime, endTime:entry.end, price:[0,6].includes(day) ? schedule.weekendPrice : schedule.weekdayPrice};
}
module.exports = {scheduledSlot};
