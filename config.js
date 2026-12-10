/* إعدادات التطبيق — كل اللي محتاج تعدّله هنا */

window.APP_CONFIG = {
    // ١) من مشروع Supabase: Settings → API
    SUPABASE_URL: 'https://dkbbepfowxwbzmbxyjyg.supabase.co',        // مثال: https://abcdefghijk.supabase.co
    SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRrYmJlcGZvd3h3YnptYnh5anlnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4NTk5MzcsImV4cCI6MjExMjQzNTkzN30.OkrvFDHyvpjkuHfBkMDWM-g3uFS43Lb0dHnI8HxWkBQ',   // المفتاح العام (anon / publishable) — مش السري

    // ٢) اسم الكلية اللي التطبيق بيخدمها
    FACULTY_NAME: 'كلية الطب والجراحة',

    // ٣) بريدك لطلبات إزالة المحتوى (بيظهر في صفحة «عن المكتبة»)
    CONTACT_EMAIL: 'migdadoo22@gmail.com',

    // ٤) اسم الباكت في التخزين (نفس اللي في schema.sql)
    BUCKET: 'lectures',

    // ٤) أقصى حجم للملف الواحد بالميجابايت (حد Supabase المجاني ٥٠ م.ب)
    MAX_UPLOAD_MB: 50,

    // ٥) السنوات والمواد — عدّلها زي ما كليتك بتمشي
    YEARS: [],
    SUBJECTS: [
        { name: 'الباطنية', en: 'Internal Medicine', short: 'ب', icon: '\uF805' },
        { name: 'الأطفال', en: 'Pediatrics', short: 'ط', icon: '\uEB41' },
        { name: 'النساء والتوليد', en: 'Obstetrics and Gynaecology', short: 'ن', icon: '\uF5F1' },
        { name: 'الجراحة العامة', en: 'General Surgery', short: 'ج', icon: '\uE131' }
    ]
};
