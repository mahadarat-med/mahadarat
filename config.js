/* إعدادات التطبيق — كل اللي محتاج تعدّله هنا */

window.APP_CONFIG = {
    // ١) من مشروع Supabase: Settings → API
    SUPABASE_URL: 'https://dkbbepfowxwbzmbxyjyg.supabase.co',        // مثال: https://abcdefghijk.supabase.co
    SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRrYmJlcGZvd3h3YnptYnh5anlnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4NTk5MzcsImV4cCI6MjExMjQzNTkzN30.OkrvFDHyvpjkuHfBkMDWM-g3uFS43Lb0dHnI8HxWkBQ',   // المفتاح العام (anon / publishable) — مش السري

    // ١ب) نسخة التطبيق الحالية + عنوان الموقع (لزر التحديث)
    APP_VERSION: '1.3',
    SITE_URL: 'https://mahadarat-med.github.io/',

    // ٢) اسم الكلية اللي التطبيق بيخدمها
    FACULTY_NAME: 'كلية الطب والجراحة',

    // ٣) بريدك لطلبات إزالة المحتوى (بيظهر في صفحة «عن المكتبة»)
    CONTACT_EMAIL: 'migdadoo22@gmail.com',

    // ٤) اسم الباكت في التخزين (نفس اللي في schema.sql)
    BUCKET: 'lectures',

    // ٤) أقصى حجم للملف الواحد بالميجابايت (حد Supabase المجاني ٥٠ م.ب)
    MAX_UPLOAD_MB: 50,

    // ٤ب) مفتاح إشعارات الهاتف العام (VAPID) — المفتاح الخاص محفوظ في الخادم بس
    VAPID_PUBLIC_KEY: 'BAtsZsAz7RVcVtDfmkTfaoZxXFB6z-wqZrjuEVbuKwXHOTewicPNZWga6padUWvYe4RqCtOGSw_c5fkwmzRtTUs',

    // ٥) السنوات والمواد — عدّلها زي ما كليتك بتمشي
    YEARS: [],
    // ٦) أقسام جوّه الحالات (Cases & Problems) لكل مادة
    CASE_SECTIONS: {
        'النساء والتوليد': ['Obse and Gyne']
    },

    SUBJECTS: [
        { name: 'الجراحة العامة', en: 'General Surgery', short: 'ج', icon: '\uE131' },
        { name: 'الباطنية', en: 'Internal Medicine', short: 'ب', icon: '\uF805' },
        { name: 'النساء والتوليد', en: 'Obstetrics and gynecology', short: 'ن', icon: '\uF5F1' },
        { name: 'الأطفال', en: 'Pediatric', short: 'ط', icon: '\uEB41' },
        { name: 'الأشعة', en: 'Radiology', short: 'أ' },
        { name: 'فسيولوجي', en: 'Physiology', short: 'ف', icon: '\uEAA2' },
        { name: 'الطوارئ', en: 'Emergency Medicine', short: 'ط', icon: '\uF803' },

        // التخصصات الجراحية — بتظهر في بوابة «التخصصات الجراحية» في الرئيسية، مش في المواد
        { name: 'جراحة العظام', en: 'Orthopedics', short: 'ع', icon: '\uF897', group: 'surgical' },
        { name: 'جراحة المسالك البولية', en: 'Urology', short: 'م', icon: '\uE137', group: 'surgical' },
        { name: 'جراحة الأوعية', en: 'Vascular Surgery', short: 'و', icon: '\uE09C', group: 'surgical' },
        { name: 'جراحة الأطفال', en: 'Pediatric Surgery', short: 'ط', icon: '\uE3F3', group: 'surgical' },
        { name: 'التخدير', en: 'Anesthesia', short: 'ت', icon: '\uE133', group: 'surgical' },
        { name: 'طب العيون', en: 'Ophthalmology', short: 'ي', icon: '\uE417', group: 'surgical' }
    ]
};
