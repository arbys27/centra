<?php
require_once __DIR__ . '/../../includes/auth_check.php';
require_once __DIR__ . '/../../config/db.php';
require_once __DIR__ . '/../../includes/db.php';

$pdo = get_pdo_connection();
$valid_date = static function ($value): bool {
    if (!is_string($value) || $value === '') {
        return false;
    }
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value);
    return $date !== false && $date->format('Y-m-d') === $value;
};

if (($_GET['action'] ?? '') === 'records') {
    header('Content-Type: application/json; charset=utf-8');
    $search = $_GET['q'] ?? '';
    $from = $_GET['from'] ?? '';
    $to = $_GET['to'] ?? '';
    $status = $_GET['status'] ?? 'all';
    $raw_page = $_GET['page'] ?? '1';
    $raw_page_size = $_GET['page_size'] ?? '10';
    $page = is_string($raw_page) ? filter_var($raw_page, FILTER_VALIDATE_INT) : false;
    $page_size = is_string($raw_page_size) ? filter_var($raw_page_size, FILTER_VALIDATE_INT) : false;
    $export_all = ($_GET['export'] ?? '') === '1';
    $allowed_statuses = ['all', 'borrowed', 'overdue', 'returned', 'damaged', 'lost'];

    if (!is_string($search) || mb_strlen($search) > 200 ||
        !is_string($from) || ($from !== '' && !$valid_date($from)) ||
        !is_string($to) || ($to !== '' && !$valid_date($to)) ||
        ($from !== '' && $to !== '' && $from > $to) ||
        !is_string($status) || !in_array($status, $allowed_statuses, true) ||
        $page === false || $page < 1 ||
        $page_size === false || !in_array($page_size, [10, 25, 50], true)) {
        http_response_code(400);
        echo json_encode(['error' => 'Choose a valid search, status, date range, and page size.']);
        exit;
    }

    $overdue_expression = iskolend_overdue_sql('b');
    $days_late_expression = iskolend_days_late_sql('b');
    $returned_late_expression = iskolend_returned_late_sql('b');
    $status_expression = "CASE
        WHEN {$overdue_expression} THEN 'overdue'
        WHEN b.status = 'Borrowed' AND b.date_returned IS NULL THEN 'borrowed'
        WHEN b.condition_on_return = 'Damaged' THEN 'damaged'
        WHEN b.condition_on_return = 'Lost' THEN 'lost'
        ELSE 'returned'
    END";
    $conditions = [];
    $parameters = [];
    if ($search !== '') {
        $conditions[] = "(b.student_no LIKE ? OR b.full_name LIKE ? OR b.program LIKE ?
            OR b.year_level LIKE ? OR COALESCE(NULLIF(b.section, ''), s.section, '') LIKE ?
            OR CONCAT(b.program, ' ', b.year_level, '-', COALESCE(NULLIF(b.section, ''), s.section, '')) LIKE ?)";
        $pattern = '%' . $search . '%';
        array_push($parameters, $pattern, $pattern, $pattern, $pattern, $pattern, $pattern);
    }
    if ($from !== '') {
        $conditions[] = 'b.date_borrowed >= ?';
        $parameters[] = $from . ' 00:00:00';
    }
    if ($to !== '') {
        $conditions[] = 'b.date_borrowed < DATE_ADD(?, INTERVAL 1 DAY)';
        $parameters[] = $to . ' 00:00:00';
    }
    if ($status !== 'all') {
        $conditions[] = $status_expression . ' = ?';
        $parameters[] = $status;
    }
    $where = $conditions ? 'WHERE ' . implode(' AND ', $conditions) : '';

    try {
        $summary_query = $pdo->prepare(
            "SELECT
                (SELECT COUNT(*) FROM iskolend_borrow
                 WHERE date_borrowed >= CURRENT_DATE()
                   AND date_borrowed < DATE_ADD(CURRENT_DATE(), INTERVAL 1 DAY)) AS borrowed_today,
                (SELECT COUNT(*) FROM iskolend_borrow
                 WHERE date_returned >= CURRENT_DATE()
                   AND date_returned < DATE_ADD(CURRENT_DATE(), INTERVAL 1 DAY)) AS returned_today,
                (SELECT COUNT(*) FROM iskolend_borrow b WHERE {$overdue_expression}) AS not_returned"
        );
        $summary_query->execute();
        $summary = $summary_query->fetch();

        $not_returned_query = $pdo->prepare(
            "SELECT b.student_no, b.full_name, b.program, b.year_level,
                    COALESCE(NULLIF(b.section, ''), s.section, '') AS section,
                    COALESCE(s.contact_number, '') AS contact_number,
                    b.item_name, b.date_borrowed, b.due_date,
                    {$days_late_expression} AS days_late
             FROM iskolend_borrow b
             LEFT JOIN students s ON s.student_no = b.student_no
             WHERE {$overdue_expression}
             ORDER BY b.date_borrowed ASC, b.id ASC"
        );
        $not_returned_query->execute();
        $not_returned = $not_returned_query->fetchAll();
        foreach ($not_returned as &$late_record) {
            $late_record['class_label'] = format_student_class(
                (string)$late_record['program'],
                (string)$late_record['year_level'],
                (string)$late_record['section']
            );
        }
        unset($late_record);
        $deadline = get_iskolend_return_deadline($pdo);
        foreach ($not_returned as &$late_record) {
            $late_record['days_late'] = (int)$late_record['days_late'];
            $late_record['lateness'] = $late_record['days_late'] === 0
                ? 'Late since ' . date('g:i A', strtotime($deadline)) . ' today'
                : $late_record['days_late'] . ' ' . ($late_record['days_late'] === 1 ? 'day' : 'days') . ' late';
        }
        unset($late_record);

        $count_query = $pdo->prepare(
            "SELECT COUNT(*)
             FROM iskolend_borrow b
             LEFT JOIN students s ON s.student_no = b.student_no
             {$where}"
        );
        $count_query->execute($parameters);
        $total = (int)$count_query->fetchColumn();
        $page_count = max(1, (int)ceil($total / $page_size));
        $page = min($page, $page_count);

        $query = $pdo->prepare(
            "SELECT b.student_no, b.full_name, b.program, b.year_level,
                    COALESCE(NULLIF(b.section, ''), s.section, '') AS section, b.item_name,
                    COALESCE(b.quantity, b.qty_borrowed, 1) AS quantity,
                    b.date_borrowed, b.due_date, b.date_returned,
                    b.condition_on_return, {$status_expression} AS record_status,
                    {$overdue_expression} AS overdue,
                    {$days_late_expression} AS days_late,
                    {$returned_late_expression} AS returned_late
             FROM iskolend_borrow b
             LEFT JOIN students s ON s.student_no = b.student_no
             {$where}
             ORDER BY b.date_borrowed DESC, b.id DESC" .
             ($export_all ? '' : ' LIMIT ? OFFSET ?')
        );
        foreach ($parameters as $index => $parameter) {
            $query->bindValue($index + 1, $parameter, PDO::PARAM_STR);
        }
        if (!$export_all) {
            $query->bindValue(count($parameters) + 1, $page_size, PDO::PARAM_INT);
            $query->bindValue(count($parameters) + 2, ($page - 1) * $page_size, PDO::PARAM_INT);
        }
        $query->execute();
        $records = $query->fetchAll();
        foreach ($records as &$record) {
            $record['quantity'] = (int)$record['quantity'];
            $record['record_status'] = (string)$record['record_status'];
            $record['days_late'] = (int)$record['days_late'];
            $record['overdue'] = (bool)$record['overdue'];
            $record['returned_late'] = (bool)$record['returned_late'];
            $record['class_label'] = format_student_class(
                (string)$record['program'],
                (string)$record['year_level'],
                (string)$record['section']
            );
        }
        unset($record);
    } catch (PDOException $exception) {
        error_log('ISKOLEND records query failed: ' . $exception->getMessage());
        http_response_code(500);
        echo json_encode(['error' => 'Unable to load borrowing records right now.']);
        exit;
    }

    echo json_encode([
        'records' => $records,
        'total' => $total,
        'page' => $page,
        'page_size' => $page_size,
        'page_count' => $page_count,
        'summary' => [
            'borrowed_today' => (int)$summary['borrowed_today'],
            'returned_today' => (int)$summary['returned_today'],
            'not_returned' => (int)$summary['not_returned'],
        ],
        'not_returned' => $not_returned,
        'return_deadline_time' => $deadline,
    ], JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

$base = '../../';
$page_title = 'ISKOLEND Records';
$initial_status = $_GET['status'] ?? 'all';
if (!is_string($initial_status) || !in_array($initial_status, ['all', 'borrowed', 'overdue', 'returned', 'damaged', 'lost'], true)) {
    $initial_status = 'all';
}
include __DIR__ . '/../../includes/header.php';
?>
<link rel="stylesheet" href="<?php echo $base; ?>assets/css/iskolend-records.css">
<style>
/* Page-level layout fixes. Scoped to .iskolend-records-page and placed after the
   external stylesheet so they win. Table and badge styling stays in iskolend-records.css. */

/* Heading card: title + subtitle truly centered, Export PDF on the right */
.iskolend-records-page .iskolend-records-heading {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 16px;
  padding: 26px 28px;
  text-align: center;
}
.iskolend-records-page .iskolend-records-heading::before { content: ""; }
.iskolend-records-page .iskolend-records-title { min-width: 0; }
.iskolend-records-page .iskolend-records-title h2 {
  margin: 0 0 6px;
  font-size: 1.5rem;
  font-weight: 650;
  letter-spacing: -.01em;
  line-height: 1.25;
}
.iskolend-records-page .iskolend-records-title p {
  margin: 0;
  color: #6c6c69;
  font-size: .95rem;
  line-height: 1.5;
}
.iskolend-records-page .iskolend-export-btn { justify-self: end; }
.iskolend-record-summary { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
.iskolend-record-summary-card { padding:16px 20px; text-align:left; color:inherit; text-decoration:none; }
.iskolend-record-summary-card.is-danger { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.iskolend-record-summary-card.is-danger .not-returned-filter { padding:0; border:0; background:transparent; color:inherit; font:inherit; text-align:left; cursor:pointer; }
.iskolend-view-list-link { flex:none; color:#812d2d; font-size:.78rem; font-weight:650; white-space:nowrap; }
.iskolend-view-list-link[hidden] { display:none; }
.iskolend-record-summary-card strong { display:block; font-size:1.4rem; }
.iskolend-record-summary-card span { color:#6c6c69; font-size:.86rem; }
.iskolend-record-summary-card.is-danger { border-color:#e3b8b8; background:#fbf1f1; color:#812d2d; }
.iskolend-not-returned { overflow:hidden; border-left:4px solid #e3e3e1; }
.iskolend-not-returned.has-overdue { border-left-color:#b42318; }
.iskolend-not-returned-heading { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:18px 20px; }
.iskolend-not-returned-heading h3 { margin:0; font-size:1.05rem; }
.iskolend-not-returned-table-wrap { overflow-x:auto; }
.iskolend-not-returned-table { width:100%; min-width:0; table-layout:fixed; font-size:.76rem; }
.iskolend-not-returned-table th,
.iskolend-not-returned-table td { padding:6px 7px; overflow-wrap:anywhere; }
.iskolend-not-returned-table th:nth-child(1),
.iskolend-not-returned-table td:nth-child(1) { width:13%; white-space:nowrap; }
.iskolend-not-returned-table th:nth-child(2),
.iskolend-not-returned-table td:nth-child(2) { width:16%; }
.iskolend-not-returned-table th:nth-child(3),
.iskolend-not-returned-table td:nth-child(3) { width:17%; }
.iskolend-not-returned-table th:nth-child(4),
.iskolend-not-returned-table td:nth-child(4) { width:12%; }
.iskolend-not-returned-table th:nth-child(5),
.iskolend-not-returned-table td:nth-child(5) { width:13%; }
.iskolend-not-returned-table th:nth-child(6),
.iskolend-not-returned-table td:nth-child(6) { width:14%; white-space:nowrap; }
.iskolend-not-returned-table th:nth-child(7),
.iskolend-not-returned-table td:nth-child(7) { width:15%; white-space:nowrap; }
.iskolend-not-returned-empty { padding:10px 18px 14px; color:#6c6c69; font-size:.88rem; }
.iskolend-not-returned.is-empty .iskolend-not-returned-heading { padding-bottom:8px; }
.iskolend-not-returned.is-empty .iskolend-not-returned-table-wrap { display:none; }
.iskolend-not-returned-empty[hidden] { display:none; }
.iskolend-overdue-row { background:#fff6f5 !important; }
.iskolend-late-tag { display:inline-block; padding:2px 7px; border-radius:99px; background:#f6eeee; color:#812d2d; font-size:.72rem; font-weight:650; white-space:nowrap; }
.iskolend-record-state { text-align:center; padding:24px !important; }
@media (max-width:575px) {
  .iskolend-not-returned-table,
  .iskolend-not-returned-table tbody,
  .iskolend-not-returned-table tr,
  .iskolend-not-returned-table td { display:block; width:100%; }
  .iskolend-not-returned-table thead { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; }
  .iskolend-not-returned-table tbody tr { margin:8px; width:calc(100% - 16px); padding:7px 10px; border:1px solid #e3e3e1; border-radius:10px; background:#fff; }
  .iskolend-not-returned-table td,
  .iskolend-not-returned-table td:nth-child(n) { display:flex; justify-content:space-between; gap:12px; width:100%; padding:5px 0; border:0; text-align:right; white-space:normal; }
  .iskolend-not-returned-table td::before { content:attr(data-label); flex:0 0 42%; color:#6c6c69; font-weight:650; text-align:left; }
  .iskolend-not-returned-table td.is-nowrap { white-space:nowrap; }
}
@media (max-width:720px) {
  .iskolend-record-summary { grid-template-columns:1fr; }
  .iskolend-not-returned-heading { align-items:stretch; flex-direction:column; }
  .iskolend-record-summary-card.is-danger { align-items:flex-start; }
}

/* Filter row: one baseline, equal control heights, consistent labels */
.iskolend-records-page .iskolend-record-filters {
  display: grid;
  grid-template-columns: minmax(220px, 2fr) minmax(140px, 1fr) minmax(140px, 1fr) minmax(140px, 1fr) minmax(120px, .8fr);
  gap: 16px;
  align-items: end;
  margin-bottom: 20px;
}
.iskolend-records-page .iskolend-record-filters > div { min-width: 0; }
.iskolend-records-page .iskolend-record-filters .form-label {
  display: block;
  margin: 0 0 6px;
  font-size: .8rem;
  font-weight: 600;
  line-height: 1.2;
  color: #6c6c69;
}
.iskolend-records-page .iskolend-record-filters .form-control,
.iskolend-records-page .iskolend-record-filters .form-select {
  width: 100%;
  height: 44px;
  margin: 0;
  padding-top: 0;
  padding-bottom: 0;
  font-size: .92rem;
}

@media (max-width: 1240px) {
  .iskolend-records-page .iskolend-record-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .iskolend-records-page .iskolend-record-search { grid-column: 1 / -1; }
}
@media (max-width: 720px) {
  .iskolend-records-page .iskolend-records-heading { grid-template-columns: 1fr; padding: 20px; }
  .iskolend-records-page .iskolend-records-heading::before { display: none; }
  .iskolend-records-page .iskolend-export-btn { justify-self: center; }
}
@media (max-width: 560px) {
  .iskolend-records-page .iskolend-record-filters { grid-template-columns: 1fr; }
}
</style>

<div class="iskolend-records-page">
  <div class="card fade-in-up iskolend-records-heading">
    <div class="iskolend-records-title">
      <h2>ISKOLEND View Records</h2>
      <p>Search, filter, and export borrowing and return history.</p>
    </div>
    <button class="btn iskolend-export-btn" type="button" id="exportIskolendPdf">Export PDF</button>
  </div>

  <section class="iskolend-record-summary" aria-label="Today's borrowing summary">
    <div class="card iskolend-record-summary-card"><strong id="borrowedTodayCount">—</strong><span>Borrowed today</span></div>
    <div class="card iskolend-record-summary-card"><strong id="returnedTodayCount">—</strong><span>Returned today</span></div>
    <div class="card iskolend-record-summary-card" id="notReturnedSummary">
      <button class="not-returned-filter" type="button" aria-label="Filter records to overdue"><strong id="notReturnedCount">—</strong><span>Not returned (overdue items right now)</span></button>
      <a class="iskolend-view-list-link" href="#notReturnedPanel" hidden>View list ↓</a>
    </div>
  </section>

  <section class="card fade-in-up">
    <form id="recordsFilters" class="iskolend-record-filters">
      <div class="iskolend-record-search">
        <label for="recordsSearch" class="form-label">Student or class</label>
        <input class="form-control" type="search" id="recordsSearch" placeholder="Search name, number, or class (e.g. BSIT 4-1)" maxlength="200">
      </div>
      <div>
        <label for="recordsStatus" class="form-label">Status</label>
        <select class="form-select" id="recordsStatus">
          <option value="all"<?php echo $initial_status === 'all' ? ' selected' : ''; ?>>All statuses</option>
          <option value="borrowed"<?php echo $initial_status === 'borrowed' ? ' selected' : ''; ?>>Borrowed</option>
          <option value="overdue"<?php echo $initial_status === 'overdue' ? ' selected' : ''; ?>>Overdue</option>
          <option value="returned"<?php echo $initial_status === 'returned' ? ' selected' : ''; ?>>Returned</option>
          <option value="damaged"<?php echo $initial_status === 'damaged' ? ' selected' : ''; ?>>Damaged</option>
          <option value="lost"<?php echo $initial_status === 'lost' ? ' selected' : ''; ?>>Lost</option>
        </select>
      </div>
      <div>
        <label for="recordsFrom" class="form-label">Borrowed from</label>
        <input class="form-control" type="date" id="recordsFrom">
      </div>
      <div>
        <label for="recordsTo" class="form-label">Borrowed to</label>
        <input class="form-control" type="date" id="recordsTo">
      </div>
      <div>
        <label for="recordsPageSize" class="form-label">Rows</label>
        <select class="form-select" id="recordsPageSize">
          <option value="10">10 / page</option>
          <option value="25">25 / page</option>
          <option value="50">50 / page</option>
        </select>
      </div>
    </form>
    <div class="table-wrap">
      <table class="table table-hover align-middle iskolend-record-table">
        <thead>
          <tr>
            <th>Student number</th><th>Name</th><th>Class</th>
            <th>Item</th><th>Quantity</th><th>Date borrowed</th><th>Due date</th>
            <th>Date returned</th><th>Condition</th><th>Days late</th><th>Status</th><th>Action</th>
          </tr>
        </thead>
        <tbody id="recordsBody"><tr><td colspan="12" class="iskolend-record-state">Loading records…</td></tr></tbody>
      </table>
    </div>
    <div class="iskolend-record-pagination">
      <span class="text-secondary" id="recordsCount" aria-live="polite"></span>
      <div class="btn-group" role="group" aria-label="Borrowing record pages">
        <button class="btn btn-outline btn-sm" type="button" id="recordsPrevious" disabled>Previous</button>
        <button class="btn btn-outline btn-sm" type="button" id="recordsNext" disabled>Next</button>
      </div>
    </div>
  </section>

  <section class="card iskolend-not-returned" id="notReturnedPanel" aria-labelledby="notReturnedTitle">
    <div class="iskolend-not-returned-heading">
      <h3 id="notReturnedTitle">Not yet returned (—)</h3>
      <button class="btn btn-outline btn-sm" type="button" id="exportNotReturnedPdf">Export not-returned list (PDF)</button>
    </div>
    <div class="iskolend-not-returned-empty" id="notReturnedEmptyMessage" hidden>Everything borrowed has been returned.</div>
    <div class="iskolend-not-returned-table-wrap">
      <table class="table align-middle iskolend-not-returned-table">
        <thead><tr><th>Student number</th><th>Name</th><th>Class</th><th>Contact number</th><th>Item</th><th>Date borrowed</th><th>How late</th></tr></thead>
        <tbody id="notReturnedBody"><tr><td colspan="7" class="iskolend-record-state">Loading overdue items…</td></tr></tbody>
      </table>
    </div>
  </section>
</div>

<script src="<?php echo $base; ?>assets/vendor/jspdf/jspdf.umd.min.js"></script>
<script src="<?php echo $base; ?>assets/vendor/jspdf/jspdf.plugin.autotable.min.js"></script>
<script src="<?php echo $base; ?>assets/js/pdf-export.js"></script>
<script>
document.addEventListener('DOMContentLoaded', function () {
  'use strict';
  var records = [];
  var page = 1;
  var pageSize = 10;
  var pageCount = 1;
  var searchTimer = null;
  var latestRequest = 0;
  var body = document.getElementById('recordsBody');
  var notReturnedBody = document.getElementById('notReturnedBody');
  var notReturnedRecords = [];

  function statusLabel(status) {
    return String(status || '').replace(/\b\w/g, function (letter) { return letter.toUpperCase(); });
  }

  function formatDate(value, includeTime) {
    if (!value) return '—';
    var source = String(value);
    var date = new Date(source.length === 10 ? source + 'T00:00:00+08:00' : source.replace(' ', 'T') + '+08:00');
    if (Number.isNaN(date.getTime())) return source;
    return date.toLocaleString(undefined, includeTime
      ? { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
      : { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: 'numeric' });
  }

  function formatDueDate(value) {
    if (!value) return '—';
    var parts = String(window.returnDeadline).split(':');
    var hour = Number(parts[0]);
    var deadline = (hour % 12 || 12) + ':' + parts[1] + ' ' + (hour >= 12 ? 'PM' : 'AM');
    return formatDate(value, false) + ', ' + deadline;
  }

  function filteredUrl(exportAll) {
    var params = new URLSearchParams({
      action: 'records',
      q: document.getElementById('recordsSearch').value.trim(),
      status: document.getElementById('recordsStatus').value,
      from: document.getElementById('recordsFrom').value,
      to: document.getElementById('recordsTo').value,
      page: String(page),
      page_size: String(pageSize)
    });
    if (exportAll) params.set('export', '1');
    return 'list.php?' + params.toString();
  }

  function appendCell(row, value) {
    var cell = document.createElement('td');
    cell.textContent = value === null || value === undefined || value === '' ? '—' : String(value);
    row.appendChild(cell);
    return cell;
  }

  function renderRows() {
    body.replaceChildren();
    if (!records.length) {
      var emptyRow = document.createElement('tr');
      var emptyCell = appendCell(emptyRow, 'No borrowing records match these filters.');
      emptyCell.colSpan = 12;
      emptyCell.className = 'iskolend-record-state';
      body.appendChild(emptyRow);
      return;
    }
    records.forEach(function (record) {
      var row = document.createElement('tr');
      if (record.overdue) row.className = 'iskolend-overdue-row';
      appendCell(row, record.student_no);
      appendCell(row, record.full_name);
      appendCell(row, record.class_label);
      appendCell(row, record.item_name);
      appendCell(row, record.quantity);
      appendCell(row, formatDate(record.date_borrowed, true));
      appendCell(row, formatDueDate(record.due_date));
      appendCell(row, formatDate(record.date_returned, true));
      appendCell(row, record.condition_on_return);
      var daysLateCell = appendCell(row, record.overdue ? record.days_late + (record.days_late === 1 ? ' day' : ' days') : '—');
      if (record.returned_late) {
        var returnedTag = document.createElement('span');
        returnedTag.className = 'iskolend-late-tag';
        returnedTag.textContent = 'Returned late';
        daysLateCell.appendChild(document.createTextNode(' '));
        daysLateCell.appendChild(returnedTag);
      }
      var statusCell = document.createElement('td');
      var badge = document.createElement('span');
      badge.className = 'iskolend-status-badge is-' + record.record_status;
      badge.textContent = statusLabel(record.record_status);
      statusCell.appendChild(badge);
      row.appendChild(statusCell);
      var actionCell = document.createElement('td');
      if (record.record_status === 'borrowed' || record.record_status === 'overdue') {
        var returnLink = document.createElement('a');
        returnLink.className = 'iskolend-record-return';
        returnLink.href = 'return.php?student_no=' + encodeURIComponent(record.student_no);
        returnLink.textContent = 'Return';
        actionCell.appendChild(returnLink);
      } else {
        actionCell.textContent = '—';
      }
      row.appendChild(actionCell);
      body.appendChild(row);
    });
  }

  function renderNotReturned() {
    notReturnedBody.replaceChildren();
    var panel = document.getElementById('notReturnedPanel');
    var emptyMessage = document.getElementById('notReturnedEmptyMessage');
    if (!notReturnedRecords.length) {
      panel.classList.add('is-empty');
      panel.classList.remove('has-overdue');
      emptyMessage.hidden = false;
      return;
    }
    panel.classList.remove('is-empty');
    panel.classList.add('has-overdue');
    emptyMessage.hidden = true;
    notReturnedRecords.forEach(function (record) {
      var row = document.createElement('tr');
      var studentNumber = appendCell(row, record.student_no);
      studentNumber.dataset.label = 'Student number';
      studentNumber.classList.add('is-nowrap');
      var name = appendCell(row, record.full_name);
      name.dataset.label = 'Name';
      var studentClass = appendCell(row, record.class_label);
      studentClass.dataset.label = 'Class';
      var contact = appendCell(row, record.contact_number);
      contact.dataset.label = 'Contact number';
      var item = appendCell(row, record.item_name);
      item.dataset.label = 'Item';
      var borrowed = appendCell(row, formatDate(record.date_borrowed, true));
      borrowed.dataset.label = 'Date borrowed';
      borrowed.classList.add('is-nowrap');
      var lateness = appendCell(row, record.lateness);
      lateness.dataset.label = 'How late';
      notReturnedBody.appendChild(row);
    });
  }

  function showLoadError(error, userAction) {
    body.replaceChildren();
    var row = document.createElement('tr');
    var cell = appendCell(row, error.message || 'Unable to load borrowing records.');
    cell.colSpan = 12;
    cell.className = 'iskolend-record-state is-error';
    body.appendChild(row);
    if (userAction) window.notify.error('Records could not be loaded', error.message || 'Unable to load borrowing records.');
  }

  function loadRecords(userAction) {
    var requestNumber = ++latestRequest;
    body.innerHTML = '<tr><td colspan="12" class="iskolend-record-state">Loading records…</td></tr>';
    return fetch(filteredUrl(false)).then(function (response) {
      return response.json().then(function (payload) {
        if (!response.ok) throw new Error(payload.error || 'Unable to load borrowing records.');
        return payload;
      });
    }).then(function (payload) {
      if (requestNumber !== latestRequest) return;
      records = payload.records || [];
      notReturnedRecords = payload.not_returned || [];
      window.returnDeadline = payload.return_deadline_time || '21:00';
      document.getElementById('borrowedTodayCount').textContent = payload.summary.borrowed_today;
      document.getElementById('returnedTodayCount').textContent = payload.summary.returned_today;
      document.getElementById('notReturnedCount').textContent = payload.summary.not_returned;
      document.getElementById('notReturnedSummary').classList.toggle('is-danger', Number(payload.summary.not_returned) > 0);
      document.getElementById('notReturnedTitle').textContent = 'Not yet returned (' + payload.summary.not_returned + ')';
      document.querySelector('#notReturnedSummary .iskolend-view-list-link').hidden = Number(payload.summary.not_returned) === 0;
      renderNotReturned();
      page = Number(payload.page) || 1;
      pageCount = Number(payload.page_count) || 1;
      renderRows();
      document.getElementById('recordsCount').textContent =
        payload.total + ' record(s) · Page ' + page + ' of ' + pageCount;
      document.getElementById('recordsPrevious').disabled = page <= 1;
      document.getElementById('recordsNext').disabled = page >= pageCount;
    }).catch(function (error) {
      if (requestNumber === latestRequest) {
        showLoadError(error, userAction);
        notReturnedBody.replaceChildren();
        var errorRow = document.createElement('tr');
        var errorCell = appendCell(errorRow, error.message || 'Unable to load overdue items.');
        errorCell.colSpan = 7;
        errorCell.className = 'iskolend-record-state is-error';
        notReturnedBody.appendChild(errorRow);
      }
    });
  }

  function filterChanged() {
    page = 1;
    loadRecords(true);
  }

  document.getElementById('recordsFilters').addEventListener('submit', function (event) {
    event.preventDefault();
  });
  document.getElementById('recordsSearch').addEventListener('input', function () {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(filterChanged, 180);
  });
  ['recordsStatus', 'recordsFrom', 'recordsTo', 'recordsPageSize'].forEach(function (id) {
    document.getElementById(id).addEventListener('change', function (event) {
      if (id === 'recordsPageSize') pageSize = Number(event.target.value);
      filterChanged();
    });
  });
  document.getElementById('recordsPrevious').addEventListener('click', function () {
    if (page > 1) { page -= 1; loadRecords(true); }
  });
  document.getElementById('recordsNext').addEventListener('click', function () {
    if (page < pageCount) { page += 1; loadRecords(true); }
  });
  document.getElementById('exportIskolendPdf').addEventListener('click', function () {
    var paramsUrl = new URL(filteredUrl(true), window.location.href);
    paramsUrl.searchParams.set('page', '1');
    fetch(paramsUrl.toString()).then(function (response) {
      return response.json().then(function (payload) {
        if (!response.ok) throw new Error(payload.error || 'Unable to load records for PDF export.');
        return payload;
      });
    }).then(function (payload) {
      if (!payload.records.length) {
        window.notify.info('No records to export', 'There are no matching records to export.');
        return;
      }
      window.returnDeadline = payload.return_deadline_time || window.returnDeadline;
      var rows = payload.records.map(function (record) {
        return [
          record.student_no,
          record.full_name,
          record.class_label,
          record.item_name,
          String(record.quantity),
          formatDate(record.date_borrowed, true),
          formatDueDate(record.due_date),
          formatDate(record.date_returned, true),
          record.condition_on_return || '—',
          record.overdue ? record.days_late : (record.returned_late ? 'Returned late' : '—'),
          statusLabel(record.record_status)
        ];
      });
      return window.exportTablePdf({
        title: 'ISKOLEND Borrowing Records',
        subtitle: 'Search: ' + (document.getElementById('recordsSearch').value.trim() || 'All students') +
          ' · Status: ' + statusLabel(document.getElementById('recordsStatus').value) +
          ' · Borrowed: ' + (document.getElementById('recordsFrom').value || 'Any date') +
          ' to ' + (document.getElementById('recordsTo').value || 'Any date'),
        columns: [
          'Student number', 'Name', 'Class', 'Item', 'Quantity',
          'Date borrowed', 'Due date', 'Date returned', 'Condition', 'Days late', 'Status'
        ],
        rows: rows,
        columnStyles: {
          0: { cellWidth: 23 },
          1: { cellWidth: 30 },
          2: { cellWidth: 22 },
          3: { cellWidth: 27 },
          4: { cellWidth: 12 },
          5: { cellWidth: 27 },
          6: { cellWidth: 25 },
          7: { cellWidth: 27 },
          8: { cellWidth: 18 },
          9: { cellWidth: 14 },
          10: { cellWidth: 18 }
        },
        horizontalPageBreak: true,
        horizontalPageBreakRepeat: [0, 1],
        filename: 'iskolend-records.pdf',
        orientation: 'portrait'
      });
    }).catch(function (error) {
      window.notify.error('PDF export failed', error.message || 'Unable to prepare the PDF.');
    });
  });

  document.getElementById('notReturnedSummary').addEventListener('click', function (event) {
    if (event.target.closest('.iskolend-view-list-link')) return;
    document.getElementById('recordsStatus').value = 'overdue';
    filterChanged();
  });
  document.querySelector('#notReturnedSummary .iskolend-view-list-link').addEventListener('click', function (event) {
    event.preventDefault();
    event.stopPropagation();
    var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('notReturnedPanel').scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
      block: 'start'
    });
  });
  document.getElementById('exportNotReturnedPdf').addEventListener('click', function () {
    if (!notReturnedRecords.length) {
      window.notify.info('No overdue items', 'There are no items to include in the not-returned list.');
      return;
    }
    window.exportTablePdf({
      title: 'ISKOLEND Not Yet Returned Items',
      subtitle: 'Overdue items as of ' + new Date().toLocaleString(),
      columns: ['Student number', 'Name', 'Class', 'Contact number', 'Item', 'Date borrowed', 'How late'],
      rows: notReturnedRecords.map(function (record) {
        return [
          record.student_no, record.full_name, record.class_label,
          record.contact_number, record.item_name, formatDate(record.date_borrowed, true), record.lateness
        ];
      }),
      filename: 'iskolend-not-returned.pdf',
      orientation: 'portrait',
      columnStyles: {
        0: { cellWidth: 22 },
        1: { cellWidth: 28 },
        2: { cellWidth: 32 },
        3: { cellWidth: 35 },
        4: { cellWidth: 29 },
        5: { cellWidth: 23 },
        6: { cellWidth: 23 }
      }
    }).catch(function (error) {
      window.notify.error('PDF export failed', error.message || 'Unable to prepare the PDF.');
    });
  });

  loadRecords(false);
  window.setInterval(function () {
    if (!document.hidden) loadRecords(false);
  }, 15000);
});
</script>
<?php include __DIR__ . '/../../includes/footer.php'; ?>