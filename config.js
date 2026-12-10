/* إعدادات التطبيق — كل اللي محتاج تعدّله هنا */

window.APP_CONFIG = {
    // ١) من مشروع Supabase: Settings → API
    SUPABASE_URL: 'https://dkbbepfowxwbzmbxyjyg.supabase.co',        // مثال: https://abcdefghijk.supabase.co
    SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRrYmJlcGZvd3h3YnptYnh5anlnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4NTk5MzcsImV4cCI6MjExMjQzNTkzN30.OkrvFDHyvpjkuHfBkMDWM-g3uFS43Lb0dHnI8HxWkBQ',   // المفتاح العام (anon / publishable) — مش السري

    // ٢) اسم الكلية اللي التطبيق بيخدمها
    FACULTY_NAME: 'كلية الطب',

    // ٣) بريدك لطلبات إزالة المحتوى (بيظهر في صفحة «عن المكتبة»)
    CONTACT_EMAIL: 'migdadoo22@gmail.com',

    // ٤) اسم الباكت في التخزين (نفس اللي في schema.sql)
    BUCKET: 'lectures',

    // ٤) أقصى حجم للملف الواحد بالميجابايت (حد Supabase المجاني ٥٠ م.ب)
    MAX_UPLOAD_MB: 50,

    // ٥) السنوات والمواد — عدّلها زي ما كليتك بتمشي
    YEARS: [
        { id: 'y1', name: 'السنة الأولى' },
        { id: 'y2', name: 'السنة الثانية' },
        { id: 'y3', name: 'السنة الثالثة' },
        { id: 'y4', name: 'السنة الرابعة' },
        { id: 'y5', name: 'السنة الخامسة' }
    ],
    SUBJECTS: [
        { year: 'y1', name: 'التشريح' },
        { year: 'y1', name: 'الأنسجة والخلايا' },
        { year: 'y1', name: 'الفسيولوجي' },
        { year: 'y1', name: 'الكيمياء الحيوية' },
        { year: 'y2', name: 'التشريح' },
        { year: 'y2', name: 'الفسيولوجي' },
        { year: 'y2', name: 'الميكروبيولوجي' },
        { year: 'y2', name: 'الباثولوجي' },
        { year: 'y3', name: 'الباثولوجي' },
        { year: 'y3', name: 'الفارماكولوجي' },
        { year: 'y3', name: 'الميكروبيولوجي' },
        { year: 'y3', name: 'الطب المجتمعي' },
        { year: 'y4', name: 'الباطنية' },
        { year: 'y4', name: 'الجراحة' },
        { year: 'y4', name: 'الأطفال' },
        { year: 'y4', name: 'النساء والتوليد' },
        { year: 'y5', name: 'الباطنية' },
        { year: 'y5', name: 'الجراحة' },
        { year: 'y5', name: 'الطب النفسي' },
        { year: 'y5', name: 'العيون' },
        { year: 'y5', name: 'الأنف والأذن والحنجرة' },
        { year: 'y5', name: 'الجلدية' }
    ]
};
