(function (global) {
  'use strict';

  function normalizeStudentProgram(program) {
    return String(program || '').trim().toLocaleUpperCase()
      .replace(/\s*-\s*/g, ' - ').replace(/\s+/g, ' ').trim();
  }

  function isValidStudentProgram(program) {
    var normalized = normalizeStudentProgram(program);
    return normalized.length > 0 && normalized.length <= 20 &&
      /^[A-Z0-9]+(?: [A-Z0-9]+| - [A-Z0-9]+)*$/.test(normalized);
  }

  function formatStudentClass(program, yearLevel, section) {
    var normalizedProgram = normalizeStudentProgram(program);
    var normalizedYear = String(yearLevel || '').trim().replace(/^(?:year\s*)?([1-5])(?:st|nd|rd|th)?$/i, '$1');
    var normalizedSection = String(section || '').trim()
      .replace(/^section\s+/i, '').toLocaleUpperCase();
    var yearSection = normalizedYear
      ? normalizedYear + (normalizedSection ? '-' + normalizedSection : '')
      : '';
    return [normalizedProgram, yearSection].filter(Boolean).join(' ');
  }

  function showStudentCard(student) {
    var container = document.getElementById('studentInfo');
    if (!container) return;
    container.replaceChildren();
    var card = document.createElement('div');
    card.className = 'student-card alert fade';
    card.setAttribute('role', 'status');

    var name = document.createElement('strong');
    name.className = 'student-card-name';
    name.textContent = student.full_name || '';
    card.appendChild(name);

    [
      ['Student Number', student.student_no],
      ['Class', student.student_class || formatStudentClass(
        student.program || student.course, student.year_level, student.section
      )]
    ].forEach(function (field) {
      var line = document.createElement('div');
      line.textContent = field[0] + ': ' + (field[1] || '—');
      card.appendChild(line);
    });
    var activeBorrowings = Array.isArray(student.active_borrowings) ? student.active_borrowings : [];
    if (Number(student.limit) > 1 && Number.isInteger(Number(student.borrowed_units))) {
      var allowance = document.createElement('div');
      allowance.className = 'student-borrow-allowance';
      var allowanceText = document.createElement('strong');
      allowanceText.textContent = 'Borrowed ' + Number(student.borrowed_units) + ' / ' + Number(student.limit);
      allowance.appendChild(allowanceText);

      var segments = document.createElement('div');
      segments.className = 'student-borrow-segments';
      segments.setAttribute('role', 'img');
      segments.setAttribute('aria-label', Number(student.borrowed_units) + ' of ' + Number(student.limit) + ' item units borrowed');
      for (var index = 0; index < Number(student.limit); index += 1) {
        var segment = document.createElement('span');
        segment.className = 'student-borrow-segment' +
          (index < Number(student.borrowed_units) ? ' is-filled' : '');
        segments.appendChild(segment);
      }
      allowance.appendChild(segments);
      card.appendChild(allowance);

    }
    var holdings = document.createElement('div');
    holdings.className = 'student-borrow-holdings';
    holdings.textContent = activeBorrowings.length
      ? 'Currently held: ' + activeBorrowings.map(function (borrowing) {
        return borrowing.item_name + ' × ' + borrowing.quantity;
      }).join(', ')
      : 'Currently held: None';
    card.appendChild(holdings);
    activeBorrowings.filter(function (borrowing) { return borrowing.overdue; }).forEach(function (borrowing) {
      var overdue = document.createElement('div');
      overdue.className = 'student-borrow-overdue';
      var badge = document.createElement('span');
      badge.className = 'badge bg-danger';
      badge.textContent = 'Overdue';
      overdue.append(badge, document.createTextNode(' ' + borrowing.item_name));
      card.appendChild(overdue);
    });
    container.appendChild(card);
    requestAnimationFrame(function () { card.classList.add('show'); });
  }

  function showBlacklistAlert(reason, student) {
    var container = document.getElementById('studentInfo');
    if (!container) return;
    container.replaceChildren();
    var alert = document.createElement('div');
    alert.className = 'student-card alert alert-danger fade blacklist-alert';
    alert.setAttribute('role', 'alert');
    var heading = document.createElement('strong');
    heading.className = 'blacklist-heading';
    heading.textContent = 'BLACKLISTED';
    alert.appendChild(heading);
    if (student) {
      var identity = document.createElement('div');
      identity.textContent = (student.full_name || '') + ' · ' + (student.student_no || '');
      alert.appendChild(identity);
    }
    var reasonLine = document.createElement('div');
    reasonLine.textContent = 'Reason: ' + (reason || 'No reason recorded.');
    alert.appendChild(reasonLine);
    container.appendChild(alert);
    requestAnimationFrame(function () { alert.classList.add('show'); });
  }

  global.showStudentCard = showStudentCard;
  global.showBlacklistAlert = showBlacklistAlert;
  global.normalizeStudentProgram = normalizeStudentProgram;
  global.isValidStudentProgram = isValidStudentProgram;
  global.formatStudentClass = formatStudentClass;
}(window));
