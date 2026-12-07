/**
 * Google Apps Script Web App for "LeetCode Daily Progress Tracker"
 * Paste into Extensions -> Apps Script in your Google Sheet, then Deploy -> Web App.
 * Updates both "Daily Progress" (best of dual IDs) and "Contest Ranking" (per-contest performance, no ratings).
 */
function doPost(e) {
  var payload = JSON.parse(e.postData.contents);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("Daily Progress");
  var summary = ss.getSheetByName("Summary");
  var contestSheet = ss.getSheetByName("Contest Ranking");
  var istDate = payload.ist_date;
  var rows = payload.rows || [];

  // 1. Find or create column for istDate (starts at column F = 6)
  var lastCol = Math.max(sheet.getLastColumn(), 5);
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var dateCol = -1;
  for (var c = 5; c < headers.length; c++) {
    var h = headers[c];
    var hStr = h instanceof Date
      ? Utilities.formatDate(h, "Asia/Kolkata", "yyyy-MM-dd")
      : String(h).trim();
    if (hStr === istDate) {
      dateCol = c + 1;
      break;
    }
  }
  if (dateCol === -1) {
    dateCol = lastCol + 1;
    sheet.getRange(1, dateCol).setValue(istDate)
      .setFontWeight("bold")
      .setBackground("#1E293B")
      .setFontColor("#FFFFFF")
      .setHorizontalAlignment("center");
  }

  // 2. Map existing LeetCode IDs (Column B, supports "id1 / id2") to row numbers
  var lastRow = Math.max(sheet.getLastRow(), 1);
  var idValues = lastRow >= 2 ? sheet.getRange(2, 2, lastRow - 1, 1).getValues() : [];
  var rowById = {};
  for (var r = 0; r < idValues.length; r++) {
    var parts = String(idValues[r][0]).split("/");
    for (var p = 0; p < parts.length; p++) {
      var key = parts[p].trim().toLowerCase();
      if (key) rowById[key] = r + 2;
    }
  }

  // 3. Upsert each student's best count for today's date column
  for (var i = 0; i < rows.length; i++) {
    var item = rows[i];
    var ukey = String(item.username || "").trim().toLowerCase();
    var targetRow = rowById[ukey];
    if (!targetRow) {
      targetRow = sheet.getLastRow() + 1;
      sheet.getRange(targetRow, 1, 1, 5).setValues([[
        item.name,
        item.id_label || item.username,
        "=SUM(F" + targetRow + ":ZZ" + targetRow + ")",
        '=COUNTIF(F' + targetRow + ':ZZ' + targetRow + ', ">=3")',
        '=IF(INDEX(F' + targetRow + ':ZZ' + targetRow + ', 1, COUNTA($F$1:$ZZ$1))>=3, "Completed", "Pending")'
      ]]);
      rowById[ukey] = targetRow;
    }
    if (item.count !== null && item.count !== undefined) {
      sheet.getRange(targetRow, dateCol).setValue(item.count).setHorizontalAlignment("center");
    }
  }

  // 4. Update Summary tab timestamp and ensure today's summary row exists
  if (summary) {
    summary.getRange("B4").setValue(payload.last_updated_ist || new Date().toISOString());
    var colLetter = columnToLetter(dateCol);
    var sumLastRow = Math.max(summary.getLastRow(), 6);
    var sumDates = sumLastRow >= 7 ? summary.getRange(7, 1, sumLastRow - 6, 1).getValues() : [];
    var foundSummary = false;
    for (var s = 0; s < sumDates.length; s++) {
      var sd = sumDates[s][0] instanceof Date
        ? Utilities.formatDate(sumDates[s][0], "Asia/Kolkata", "yyyy-MM-dd")
        : String(sumDates[s][0]).trim();
      if (sd === istDate) {
        foundSummary = true;
        break;
      }
    }
    if (!foundSummary) {
      var nextSumRow = sumLastRow + 1;
      summary.getRange(nextSumRow, 1, 1, 4).setValues([[
        istDate,
        '=COUNTIF(\'Daily Progress\'!' + colLetter + '2:' + colLetter + '100, ">=3")',
        '=COUNTIF(\'Daily Progress\'!' + colLetter + '2:' + colLetter + '100, "<3")',
        '=IFERROR(B' + nextSumRow + '/B2, 0)'
      ]]);
    }
  }

  // 5. Update Contest Ranking tab with latest contest performance (no ratings)
  var contestRows = payload.contest_rows || [];
  if (contestSheet && contestRows.length > 0) {
    var out = [];
    for (var j = 0; j < contestRows.length; j++) {
      var cr = contestRows[j];
      out.push([
        cr.cohort_rank !== null && cr.cohort_rank !== undefined ? cr.cohort_rank : "—",
        cr.name,
        cr.username,
        cr.contest_title,
        cr.problems_solved_label,
        cr.score_or_rank_label,
        cr.finish_time_label,
        cr.attendance_status
      ]);
    }
    contestSheet.getRange(2, 1, Math.max(contestSheet.getLastRow(), 2), 8).clearContent();
    contestSheet.getRange(2, 1, out.length, 8).setValues(out);
  }

  return ContentService.createTextOutput(JSON.stringify({ ok: true }))
    .setMimeType(ContentService.MimeType.JSON);
}

function columnToLetter(col) {
  var temp = "";
  var letter = "";
  while (col > 0) {
    temp = (col - 1) % 26;
    letter = String.fromCharCode(temp + 65) + letter;
    col = (col - temp - 1) / 26;
  }
  return letter;
}
