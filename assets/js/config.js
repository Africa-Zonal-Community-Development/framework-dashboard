/* Supabase connection for the AZF dashboard.
   The publishable key is safe to expose: what each visitor can do is controlled
   by Row Level Security in the database (public read, admin-only write). */
window.AZF_CONFIG = {
  supabaseUrl: 'https://qrupztbikmjnjytxtfso.supabase.co',
  supabaseKey: 'sb_publishable_dx7kcb0BKrXtOik3K6n6Ew_V3VmZEsX',
  // Ready-made 2-page summary PDFs by year. Years without one open the summary page (print or save as PDF).
  summaryPdfs: { 2026: 'assets/AZF-2026-summary.pdf' }
};
