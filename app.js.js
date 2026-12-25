// The "brain": takes messy filings and returns clean data + a list of problems.
const TO_RUPEES = { rupees: 1, lakhs: 100000, crores: 10000000 };

// "29/10/2019" -> "2019-10-29"
function fixDate(text) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text || "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : text;
}

// "2019-20" -> 2019
const startYear = (fy) => Number(fy.slice(0, 4));
const yearName = (y) => `${y}-${String((y + 1) % 100).padStart(2, "0")}`;

// "2019-2020" -> "2019-20", so both spellings mean the same year
function fixYear(text) {
  const m = /^(\d{4})-(?:\d{2})?(\d{2})$/.exec(String(text || "").trim());
  return m ? `${m[1]}-${m[2]}` : text;
}

function cleanData(data) {
  if (!data || !Array.isArray(data.filings) || data.filings.length === 0) {
    throw new Error("No filings found in this file.");
  }
  const problems = [];

  // 1. Fix dates, then remove exact copies
  const seen = new Set();
  const filings = [];
  for (const raw of data.filings) {
    const f = { ...raw, filed: fixDate(raw.filed), financial_year: fixYear(raw.financial_year) };
    const key = JSON.stringify(f, Object.keys(f).sort());
    if (seen.has(key)) problems.push(`Filing ${f.id} appears twice. Counted once.`);
    else { seen.add(key); filings.push(f); }
  }
  filings.sort((a, b) => String(a.filed).localeCompare(String(b.filed)));

  // 2. One set of accounts per year (the later filing wins), in rupees
  const byYear = {};
  for (const f of filings.filter((f) => f.form === "Accounts")) {
    const unit = TO_RUPEES[f.unit];
    if (!unit || !f.financial_year || typeof f.revenue !== "number" || typeof f.profit !== "number") {
      problems.push(`Filing ${f.id} has missing or unreadable figures. Skipped.`);
      continue;
    }
    const year = f.financial_year;
    const entry = { year, revenue: Math.round(f.revenue * unit), profit: Math.round(f.profit * unit), unit: f.unit, id: f.id };
    if (byYear[year]) {
      entry.earlier = byYear[year];
      problems.push(`${year} accounts were filed again. The later filing is used.`);
    }
    byYear[year] = entry;
  }
  const accounts = Object.values(byYear).sort((a, b) => startYear(a.year) - startYear(b.year));

  const units = [...new Set(Object.values(byYear).map((a) => a.unit))];
  if (units.length > 1) problems.push(`Money is written in ${units.join(", ")}. We converted everything to rupees.`);

  // 3. Wrong unit: "lakhs" that only make sense as crores
  for (let i = 1; i < accounts.length; i++) {
    const before = accounts[i - 1], now = accounts[i];
    const asCrores = now.revenue * 100;
    if (now.unit === "lakhs" && now.revenue < before.revenue / 20 &&
        asCrores > before.revenue / 3 && asCrores < before.revenue * 3) {
      now.revenue = asCrores;
      now.profit *= 100;
      now.corrected = true;
      problems.push(`${now.year} is marked "lakhs" but looks like crores. We corrected it (our assumption).`);
    }
  }

  // 4. Missing years stay empty (null), never zero
  const years = [];
  if (accounts.length) {
    for (let y = startYear(accounts[0].year); y <= startYear(accounts.at(-1).year); y++) {
      const found = byYear[yearName(y)];
      if (!found) problems.push(`No accounts for ${yearName(y)} in this file.`);
      years.push(found || { year: yearName(y), revenue: null, profit: null });
    }
  }

  // 5. Annual returns not in the file
  const returns = new Set(filings.filter((f) => f.form === "Annual return").map((f) => f.financial_year));
  const noReturn = years.map((y) => y.year).filter((y) => !returns.has(y));
  if (noReturn.length) problems.push(`No annual return in this file for: ${noReturn.join(", ")}.`);

  // 6. A loan repaid before it was registered
  for (const paid of filings.filter((f) => f.form === "Loan repaid")) {
    const loan = filings.find((f) => f.form === "Loan registered" && f.lender === paid.lender && f.amount_inr === paid.amount_inr);
    if (loan && paid.filed < loan.filed) {
      problems.push(`Loan from ${paid.lender} shows as repaid (${paid.filed}) before it was registered (${loan.filed}). Please check.`);
    }
  }

  return { company: data.company || "Unnamed company", filings, years, problems };
}

// Used by the web page
async function loadData() {
  const response = await fetch("filings.json");
  if (!response.ok) throw new Error("Could not load filings.json");
  return cleanData(await response.json());
}

// Lets us test on the laptop with Node
if (typeof module !== "undefined") module.exports = { cleanData };
