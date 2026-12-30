// Google Apps Script web apps do not expose their response to a browser when
// called with no-cors. Awaiting fetch still makes the browser finish sending
// the request before the form is reported as saved.
export const SHEETS_FORM_URL = import.meta.env.VITE_SHEETS_FORM_URL ||
  'https://script.google.com/macros/s/AKfycbwkczy9TswS6OOXiPZr2K13_uPGCU8OTz32oWC5knGHsb2tEykcGYjCYAmENbxQqtu0/exec';

export const SHEETS_MAINTENANCE_URL = import.meta.env.VITE_SHEETS_MAINTENANCE_URL ||
  'https://script.google.com/macros/s/AKfycbydh5t8duV6t8MItonvFJ2nxYtSjyE-PApwKdf-PTaB52NNgtymi-7S4kNf29ao22oF/exec';

export const SHEETS_BATTERY_TEST_URL = import.meta.env.VITE_SHEETS_BATTERY_TEST_URL ||
  'https://script.google.com/macros/s/AKfycbx-YotEtl1_mprMd4smqhHnxV_iBHlegHIvdtvgajVZU1nv290OtaSsKbu76XxSx_Yc4w/exec';

export const SHEETS_DEEP_CLEANING_URL = import.meta.env.VITE_SHEETS_DEEP_CLEANING_URL ||
  'https://script.google.com/macros/s/AKfycbwQmrM9Nh8d2ZWml2as74Lc3BwfWwlJAjwz9EvQcJUGknRT1cSEj7yUp65KD3k-PmU1/exec';

export const SHEETS_BATTERY_RANGE_TEST_URL = import.meta.env.VITE_SHEETS_BATTERY_RANGE_TEST_URL ||
  'https://script.google.com/macros/s/AKfycbwDf89NgT8MXYytvKZj747jgXQ8Jz__minfVaXeVsr6ZS52sGLiRlNiHorEBiftWtUxFw/exec';

export const SHEETS_CYCLE_DAMAGED_URL = import.meta.env.VITE_SHEETS_CYCLE_DAMAGED_URL ||
  'https://script.google.com/macros/s/AKfycbwjl6wI8gS5mXSmOSOmSIH0eHac9kYrk7ZS26S1RwesVFaHL3KHdLdhu40HjGR5UFr6OA/exec';

export const SHEETS_GPS_URL = import.meta.env.VITE_SHEETS_GPS_URL || '';

export async function saveToSheet(payload, url = SHEETS_FORM_URL) {
  if (
    url === SHEETS_DEEP_CLEANING_URL ||
    url === SHEETS_BATTERY_RANGE_TEST_URL ||
    url === SHEETS_CYCLE_DAMAGED_URL
  ) {
    await fetch(url, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    });
    return;
  }
  const formData = new FormData();
  formData.append('data', JSON.stringify(payload));
  await fetch(url, { method: 'POST', mode: 'no-cors', body: formData });
}
