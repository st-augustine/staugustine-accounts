/* St. Augustine Accounts — Student Admission & Record Form (read-only).
 * This module registers exactly one accountant-only page. It uses the
 * existing in-memory Student Master and school settings, never writes data,
 * and keeps print styling independent of all existing reports/receipts.
 */
(function () {
  'use strict';
  const PAGE = 'studentAdmissionRecord';
  const TITLE = 'Student Admission & Record Form';
  if (typeof navItems !== 'function' || typeof renderPage !== 'function' ||
      typeof isAccountant !== 'function' || typeof db === 'undefined') return;
  if (PAGE_TITLES[PAGE]) return;

  const printStyle = `
    @page{size:A4 portrait;margin:12mm}
    *{box-sizing:border-box}
    html,body{margin:0;padding:0;color:#14243a;font-family:Arial,sans-serif;font-size:11pt}
    .paper{width:100%;max-width:186mm;min-height:250mm;margin:0 auto;border:1px solid #294563;padding:7mm;display:flex;flex-direction:column}
    .school{display:flex;align-items:center;justify-content:center;gap:4mm;text-align:center;padding-bottom:3mm;border-bottom:2px solid #294563}
    .school img{width:18mm;height:18mm;object-fit:contain;flex:none}
    .school h1{font-size:19pt;line-height:1.2;margin:0;overflow-wrap:anywhere;color:#17365d}
    .school p{font-size:10pt;margin:1.8mm 0 0;overflow-wrap:anywhere}
    .document-title{text-align:center;border:1.5px solid #17365d;margin:3mm 0;padding:2mm;color:#17365d;font-weight:800;font-size:13pt;letter-spacing:.4px}
    .section-heading{font-size:10pt;font-weight:800;color:#17365d;letter-spacing:.7px;border-bottom:1px solid #294563;padding-bottom:1mm;margin:3mm 0 1.5mm}
    .student-top{display:grid;grid-template-columns:minmax(0,1fr) 35mm;gap:6mm;align-items:start}
    .photo{width:35mm;height:45mm;border:1px dashed #294563;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:2mm;text-align:center;color:#334155;font-size:9pt}
    .photo b{font-size:11pt;letter-spacing:1px}
    .two{display:grid;grid-template-columns:1fr 1fr;gap:1.2mm 6mm}
    .field{min-width:0;min-height:10mm;padding:.6mm 0 .6mm}
    .field-label{display:block;color:#465467;font-size:9pt;font-weight:700;margin-bottom:1mm}
    .field-value{display:block;min-height:4.5mm;border-bottom:1px solid #718096;padding:0 0 .6mm;font-size:11pt;font-weight:500;overflow-wrap:anywhere;white-space:pre-wrap}
    .full{grid-column:1/-1}
    .declaration{margin-top:3mm;border:1px solid #294563;padding:3mm;line-height:1.35;break-inside:avoid}
    .declaration b{color:#17365d;font-size:10pt;letter-spacing:.4px}
    .declaration p{margin:2mm 0 0;font-size:10pt}
    .signatures{margin-top:auto;padding-top:9mm;display:grid;grid-template-columns:1fr 1fr;gap:10mm;text-align:center;break-inside:avoid}
    .signature-line{border-top:1px solid #294563;padding-top:2mm;font-size:9.5pt;font-weight:700}
    .footer{display:flex;justify-content:space-between;align-items:end;gap:5mm;margin-top:4mm;font-size:10pt}
    .stamp{border:1px dashed #9aa8ba;width:34mm;height:13mm;display:grid;place-items:center;color:#465467;font-size:9pt}
    @media screen{body{background:#edf2f7;padding:12px}.paper{background:#fff;box-shadow:0 2px 12px #0002}}
    @media screen and (max-width:570px){.paper{padding:4mm;min-height:0}.school h1{font-size:14pt}.school img{width:15mm;height:15mm}.document-title{font-size:10pt}.student-top{gap:3mm}.two{gap:2mm 3mm}.field-value{font-size:10pt}.signatures{padding-top:14mm}}
    @media print{html,body{background:#fff}.paper{box-shadow:none;margin:0;break-inside:avoid}}
  `;

  const clean = v => String(v ?? '').trim();
  const field = (label, value, full = false) =>
    `<div class="field${full ? ' full' : ''}"><span class="field-label">${esc(label)}</span><span class="field-value">${esc(clean(value)) || '&nbsp;'}</span></div>`;
  function address(s, prefix) {
    const municipality = clean(s[prefix + 'Municipality']);
    const ward = clean(s[prefix + 'Ward']);
    const country = clean(s[prefix + 'Country']);
    const parts = [municipality, ward ? 'Ward ' + ward : '', clean(s[prefix + 'District']), clean(s[prefix + 'Province'])].filter(Boolean);
    // Country defaults to Nepal in the existing mapper; don't present a default
    // country alone as if a full address was supplied.
    if (parts.length || (country && country !== 'Nepal')) parts.push(country);
    return parts.filter(Boolean).join(', ');
  }
  function formDocument(s) {
    const settings = db.settings || {};
    const logo = clean(settings.logoData);
    const logoOK = /^(https:\/\/|blob:|data:image\/(png|jpeg|webp|gif);base64,)/i.test(logo);
    const contact = [...new Set([clean(s.mobileNumber), clean(s.phone)].filter(Boolean))].join(' / ');
    const permanent = address(s, 'perm');
    const temporary = s.tempSameAsPermanent ? (permanent ? 'Same as permanent address' : '') : address(s, 'temp');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Student Admission &amp; Record Form</title><style>${printStyle}</style></head><body>
      <main class="paper"><header class="school">${logoOK ? `<img src="${esc(logo)}" alt="School logo" referrerpolicy="no-referrer">` : ''}
        <div><h1>${esc(settings.schoolName || 'St. Augustine Academic Foundation')}</h1><p>${esc(settings.address || '')}</p>${settings.phone ? `<p>Phone: ${esc(settings.phone)}</p>` : ''}</div></header>
        <div class="document-title">STUDENT ADMISSION &amp; RECORD FORM</div>
        <h2 class="section-heading">STUDENT INFORMATION</h2>
        <div class="student-top"><div>${field('Student Name',s.name)}${field('Registration No.',s.registrationNo)}
          <div class="two">${field('Class',s.className)}${field('Roll No.',s.roll)}</div></div>
          <div class="photo"><b>PHOTO</b><span>Paste passport-size<br>photograph here</span><span>35 × 45 mm</span></div></div>
        <div class="two">${field('Academic Year',s.year)}${field('Date of Birth (BS)',s.dobNp)}
          ${field('Gender',s.gender)}${field('Admission Date (BS)',s.admissionDate || '')}
          ${field('Record Entry Date (BS)',s.createdDate)}${field('Contact Number',contact)}</div>
        <h2 class="section-heading">PARENTS &amp; GUARDIAN INFORMATION</h2>
        <div class="two">${field("Father's Name",s.fatherName)}${field("Mother's Name",s.motherName)}
          ${field("Guardian's Name",s.guardian,true)}
          ${field('Permanent Address',permanent,true)}${field('Temporary Address',temporary,true)}</div>
        <div class="declaration"><b>PARENT / GUARDIAN DECLARATION</b><p>I hereby declare that the information provided above is true and correct. I agree to abide by the rules and regulations of the school.</p></div>
        <div class="signatures"><div class="signature-line">Parent / Guardian Signature</div><div class="signature-line">Principal's Signature</div></div>
        <footer class="footer"><span>Date: ____________________</span><div class="stamp">School Stamp</div></footer>
      </main></body></html>`;
  }

  function renderAdmissionRecord() {
    if (!isAccountant()) return unauthorized();
    const host = document.querySelector('#content');
    if (!host) return;
    host.innerHTML = `<div class="section premium-section">
      <div class="section-title"><div><h3>${TITLE}</h3><p>Select one student and print the A4 record for the parent or guardian to sign.</p></div><button type="button" class="btn primary" id="saArPrint" disabled>Print A4 / PDF</button></div>
      <div class="form-grid three">
        <div><label for="saArYear">Academic Year</label><select id="saArYear">${yearsOptions(getYear())}</select></div>
        <div><label for="saArClass">Class</label><select id="saArClass">${classesOptions()}</select></div>
        <div><label for="saArStudent">Student</label><select id="saArStudent" disabled><option value="">Select Student</option></select></div>
      </div>
      <p class="card-note" style="margin:12px 0">Uses the saved Student Master only. Admission Date is left blank when not separately recorded; Record Entry Date is shown as stored. Missing details may be filled by hand on the printed form.</p>
      <div id="saArPreview" class="empty">Select a class and student to preview the form.</div>
    </div>`;
    const year = host.querySelector('#saArYear');
    const cls = host.querySelector('#saArClass');
    const student = host.querySelector('#saArStudent');
    const preview = host.querySelector('#saArPreview');
    const print = host.querySelector('#saArPrint');
    function currentRows() {
      return (db.students || []).filter(s => s.active !== false && String(s.year) === year.value && String(s.className) === cls.value);
    }
    function selected() {
      if (!isAccountant() || session.page !== PAGE || !host.contains(student) || !student.value) return null;
      const matches = currentRows().filter(s => String(s.id) === student.value);
      return matches.length === 1 ? matches[0] : null;
    }
    function show() {
      const record = selected();
      print.disabled = !record;
      preview.replaceChildren();
      if (!record) {
        preview.className = 'empty';
        preview.textContent = cls.value && !currentRows().length ? 'No saved students in the selected class and year.' : 'Select a student to preview the form.';
        return;
      }
      preview.className = '';
      const frame = document.createElement('iframe');
      frame.title = 'A4 Student Admission and Record Form Preview';
      frame.setAttribute('sandbox','');
      frame.style.cssText = 'display:block;width:100%;height:1120px;border:1px solid #cbd5e1;border-radius:5px;background:#edf2f7';
      frame.srcdoc = formDocument(record);
      preview.append(frame);
    }
    function fillStudents() {
      const rows = cls.value ? currentRows().slice().sort((a,b) => clean(a.name).localeCompare(clean(b.name)) || clean(a.registrationNo).localeCompare(clean(b.registrationNo))) : [];
      student.replaceChildren(new Option('Select Student',''));
      for (const s of rows) student.add(new Option([clean(s.registrationNo),clean(s.name)].filter(Boolean).join(' — '),String(s.id)));
      student.disabled = !rows.length;
      show();
    }
    year.addEventListener('change', () => { cls.value = ''; fillStudents(); });
    cls.addEventListener('change', fillStudents);
    student.addEventListener('change', show);
    print.addEventListener('click', () => {
      const record = selected();
      if (!record) { show(); return toast('Select one student first.'); }
      const popup = window.open('', '_blank', 'width=900,height=1050');
      if (!popup) return toast('Allow pop-ups for Print / PDF.');
      popup.document.open();
      popup.document.write(formDocument(record));
      popup.document.close();
      let printed = false;
      const trigger = () => { if (printed || popup.closed) return; printed = true; popup.focus(); popup.print(); };
      const pending = [...popup.document.images].filter(img => !img.complete);
      const wait = pending.map(img => new Promise(resolve => {
        img.addEventListener('load',resolve,{once:true});
        img.addEventListener('error',resolve,{once:true});
        if (img.complete) resolve();
      }));
      Promise.all(wait).then(trigger);
      // Bound waiting time for remote school logo; never block the form.
      setTimeout(trigger, 4000);
    });
  }

  PAGE_TITLES[PAGE] = TITLE;
  const previousNavItems = navItems;
  navItems = function () {
    const items = previousNavItems.apply(this, arguments);
    if (!isAccountant() || items.some(x => x[0] === PAGE)) return items;
    const next = items.slice();
    const index = next.findIndex(x => x[0] === 'students');
    next.splice(index < 0 ? next.length : index + 1, 0, [PAGE,'▤','Admission & Record Form']);
    return next;
  };
  window.navItems = navItems;
  const previousRenderPage = renderPage;
  renderPage = function () {
    if (session.page !== PAGE) return previousRenderPage.apply(this, arguments);
    renderSideNav();
    document.querySelector('#pageTitle').textContent = TITLE;
    document.querySelector('#breadcrumb').textContent = 'Accounts > ' + TITLE;
    renderAdmissionRecord();
  };
  window.renderPage = renderPage;
})();
