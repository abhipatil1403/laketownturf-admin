const dateLabel = (date, monthOnly = false) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC', day: monthOnly ? undefined : 'numeric',
  month: monthOnly ? 'long' : 'short', year: 'numeric'
}).format(new Date(date));

function timeLabel(time) {
  const [hour, minute] = time.split(':').map(Number);
  return (hour % 12 || 12) + ':' + String(minute).padStart(2, '0') + (hour >= 12 ? ' PM' : ' AM');
}

function countLabel(n, singular, plural = singular + 's') {
  return n + ' ' + (n === 1 ? singular : plural);
}

module.exports = { dateLabel, timeLabel, countLabel };
