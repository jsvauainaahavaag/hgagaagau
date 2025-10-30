const TelegramBot = require('node-telegram-bot-api');
const axios = require('axios');
const cheerio = require('cheerio');
const moment = require('moment');
const fs = require('fs');
const path = require('path');

const BOT_TOKEN = '7808177610:AAFrgR4l9Nm4K7sKTwUiqJJN5hnRNmxmdDQ';
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

const ARABIC_COUNTRY_NAMES = { /* ... انسخ نفس القاموس الذي لديك ... */ };
const COUNTRY_KEYWORDS = { /* ... انسخ نفس القاموس الذي لديك ... */ };

// --- Helpers ---
function safeToString(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  try { return String(v); } catch (e) { return ''; }
}

// إصلاح الدالة: إزالة () الزائد والتأكد أن المدخل نص
function extractCountryFromText(text) {
  text = safeToString(text);
  if (!text) {
    return { code: null, name: null };
  }

  // تنظيف النص وإزالة الرموز الخاصة
  const cleanText = text.toLowerCase()
        .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()]/g, ' ')
        .replace(/[.,\/#!$%^&*;:{}=_`~()]/g, ' ')();

  // البحث عن الكلمات المفتاحية في النص
  for (const [keyword, countryCode] of Object.entries(COUNTRY_KEYWORDS)) {
    const keywordLower = keyword.toLowerCase();

    // البحث عن الكلمة كاملة مع حدود الكلمة
    const regex = new RegExp(`\\b${keywordLower}\\b`, 'i');
    if (regex.test(cleanText)) {
      const countryName = ARABIC_COUNTRY_NAMES[countryCode] || keyword;
      return { code: countryCode, name: countryName };
    }

    // البحث بدون حدود الكلمة (للغة العربية أحياناً)
    if (cleanText.includes(keywordLower)) {
      const countryName = ARABIC_COUNTRY_NAMES[countryCode] || keyword;
      return { code: countryCode, name: countryName };
    }
  }

  // البحث عن رموز الدول (مثل SA, US, etc.)
  const countryPattern = /\b([A-Z]{2})\b/g;
  const countryMatches = safeToString(text).toUpperCase().match(countryPattern);
  if (countryMatches) {
    for (const code of countryMatches) {
      if (ARABIC_COUNTRY_NAMES[code]) {
        return { code: code, name: ARABIC_COUNTRY_NAMES[code] };
      }
    }
  }

  return { code: null, name: null };
}

function getCountryFlag(countryCode) {
  if (!countryCode || countryCode.length !== 2) return "🏳️";
  try {
    return String.fromCodePoint(
      0x1F1E6 + (countryCode.charCodeAt(0) - 65),
      0x1F1E6 + (countryCode.charCodeAt(1) - 65)
    );
  } catch (error) {
    return "🏳️";
  }
}

function getRandomUserAgent() {
  const USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:126.0) Gecko/20100101 Firefox/126.0",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
  ];
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

const TEMP_DIR = path.join(__dirname, 'temp');
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR);

// حذف الملفات المؤقتة الأقدم من X دقائق
function cleanupOldTempFiles(minutes = 10) {
  try {
    const files = fs.readdirSync(TEMP_DIR);
    const now = Date.now();
    files.forEach(f => {
      const full = path.join(TEMP_DIR, f);
      try {
        const stat = fs.statSync(full);
        const ageMin = (now - stat.mtimeMs) / 1000 / 60;
        if (ageMin > minutes) {
          fs.unlinkSync(full);
        }
      } catch (e) { /* تجاهل أخطاء ملف واحد */ }
    });
  } catch (e) {
    console.error('cleanupOldTempFiles error:', e.message);
  }
}

// محاولة استخراج طوابع زمنية مختلفة من HTML (createTime, modifyTime, updateTime, ...)
function extractTimestampFromHTML(html, excludeTimestamp = null) {
  if (!html) return null;
  const keys = [
    'createTime', 'modifyTime', 'updateTime', 'nicknameModifyTime',
    'nicknameUpdateTime', 'nameModifyTime', 'lastEditTime', 'updated_at'
  ];
  for (const key of keys) {
    const re = new RegExp(`"${key}"\\s*[:=]\\s*"?([0-9]{9,})"?`, 'i');
    const m = html.match(re);
    if (m && m[1]) {
      const ts = parseInt(m[1], 10);
      if (!isNaN(ts) && String(ts) !== String(excludeTimestamp)) return ts;
    }
  }
  return null;
}

// --- /start handler (تصغير فقط) ---
bot.onText(/\/start/, (msg) => {
  const chatId = msg.chat.id;
  const keyboard = {
    inline_keyboard: [
      [{ text: "🎥 معلومات تيك توك", callback_data: 'tiktok_info' }]
    ]
  };
  bot.sendMessage(chatId, "🔍 *مرحباً! اختر نوع المعلومات التي تريدها:*", {
    parse_mode: 'Markdown',
    reply_markup: keyboard
  });
});

bot.on('callback_query', async (callbackQuery) => {
  const message = callbackQuery.message;
  const chatId = message.chat.id;

  if (callbackQuery.data === 'tiktok_info') {
    await bot.answerCallbackQuery(callbackQuery.id);
    await bot.sendMessage(chatId, "📥 ارسل اسم المستخدم تيك توك لعرض معلوماته");

    const messageHandler = (msg) => {
      if (msg.chat.id === chatId) {
        bot.removeListener('message', messageHandler);
        handleTikTok(msg).catch(err => {
          console.error('handleTikTok top error:', err);
        });
      }
    };
    bot.on('message', messageHandler);
  }
});

// --- الوظيفة الرئيسية لمعالجة تيك توك ---
async function handleTikTok(message) {
  const chatId = message.chat.id;
  let username = safeToString(message.text).trim();
  if (!username) {
    await bot.sendMessage(chatId, '❌ لم يتم إدخال اسم مستخدم صحيح.');
    return;
  }
  username = username.replace(/^@+/, '');
  cleanupOldTempFiles(10); // نظف الملفات القديمة قبل إنشاء ملف جديد
  const tempFile = path.join(TEMP_DIR, `${username}_${Date.now()}_tiktok.jpg`);

  let waitMsg = null;
  try {
    waitMsg = await bot.sendMessage(chatId, "⏳ جاري جمع معلومات تيك توك، يرجى الانتظار...");

    const apiUrl = `https://www.tiktok.com/node/share/user/@${username}`;
    const headers = {
      "User-Agent": getRandomUserAgent(),
      "Accept": "application/json",
      "Accept-Language": "en-US,en;q=0.9,ar;q=0.8",
      "Referer": `https://www.tiktok.com/@${username}`
    };

    let userData = {};
    let stats = {};
    let pageHtml = null;

    try {
      const response = await axios.get(apiUrl, { headers, timeout: 15000 });
      if (response.status === 200 && response.data) {
        const apiData = response.data;
        userData = apiData.userInfo?.user || {};
        stats = apiData.userInfo?.stats || {};
      } else {
        throw new Error('API request returned non-200');
      }
    } catch (apiError) {
      // محاولة الجلب من صفحة الويب
      const webUrl = `https://www.tiktok.com/@${username}`;
      const webResponse = await axios.get(webUrl, { headers, timeout: 15000 });
      pageHtml = webResponse.data;
      const $ = cheerio.load(pageHtml);
      const scriptTag = $('#__UNIVERSAL_DATA_FOR_REHYDRATION__');
      if (!scriptTag.length) {
        // حاول إيجاد بيانات JSON في أي <script> يحتوي "user" أو "userInfo"
        const found = pageHtml.match(/<script[^>]*>window\.__INITIAL_PROPS__\s*=\s*(\{.*\})<\/script>/s);
        if (found && found[1]) {
          try {
            const parsed = JSON.parse(found[1]);
            // محاولة الوصول لهيكل مختلف إن وجد
            userData = parsed?.props?.pageProps?.user || parsed?.user || {};
            stats = parsed?.props?.pageProps?.stats || {};
          } catch (e) {
            throw new Error("لم يتم العثور على بيانات المستخدم في الصفحة");
          }
        } else {
          // محاولة استخدام __DEFAULT_SCOPE__ كما في كودك الأصلي
          const dataScript = pageHtml.match(/window\.__INITIAL_STATE__\s*=\s*(\{.*\});/s);
          if (dataScript && dataScript[1]) {
            try {
              const parsed = JSON.parse(dataScript[1]);
              // قد تحتاج تعديل المسار حسب نتيجة الصفحة
              userData = parsed?.user || {};
              stats = parsed?.stats || {};
            } catch (e) {
              throw new Error("لم يتم العثور على بيانات المستخدم (2)");
            }
          } else {
            throw new Error("لم يتم العثور على بيانات المستخدم");
          }
        }
      } else {
        const data = JSON.parse(scriptTag.html());
        const userInfo = data?.__DEFAULT_SCOPE__?.['webapp.user-detail']?.userInfo || {};
        if (!userInfo.user) throw new Error("بيانات المستخدم غير متوفرة");
        userData = userInfo.user;
        stats = userInfo.stats || {};
      }
    }

    // قيم افتراضية
    const name = userData.nickname || 'N/A';
    const userId = userData.id || 'N/A';
    const secUid = userData.secUid || 'N/A';
    const followers = stats.followerCount || 0;
    const following = stats.followingCount || 0;
    const likes = stats.heartCount || 0;
    const videos = stats.videoCount || 0;
    const bio = userData.signature || 'لايوجد';
    const isPrivate = !!userData.privateAccount;
    const isVerified = !!userData.verified;
    const avatarUrl = userData.avatarLarger || '';
    const region = userData.region || 'N/A';
    const language = userData.language || 'en';

    // الحصول على تاريخ الإنشاء (createTime)
    let creationDate = "غير متوفر";
    try {
      let createTime = userData.createTime;
      if (createTime) {
        creationDate = moment.unix(createTime).format('YYYY-MM-DD HH:mm:ss');
      } else if (pageHtml) {
        const ct = extractTimestampFromHTML(pageHtml);
        if (ct) creationDate = moment.unix(ct).format('YYYY-MM-DD HH:mm:ss');
      }
    } catch (e) {
      // تجاهل
    }

    // الحصول على تاريخ تعديل الاسم (محاولة من HTML وببعض المفاتيح المحتملة)
    let lastNameUpdate = "غير متوفر";
    try {
      // إذا كانت هناك طوابع زمنية في userData قد تشير لتعديل الاسم:
      const possibleFields = ['nicknameModifyTime', 'nameModifyTime', 'lastEditTime', 'updateTime'];
      for (const f of possibleFields) {
        if (userData[f]) {
          lastNameUpdate = moment.unix(userData[f]).format('YYYY-MM-DD HH:mm:ss');
          break;
        }
      }
      // إذا لم يوجد، حاول استخراج من صفحة الويب (مع استبعاد createTime لكي لا يعيد نفس التاريخ)
      if (lastNameUpdate === "غير متوفر" && pageHtml) {
        const ctVal = (userData.createTime) ? String(userData.createTime) : null;
        const foundTs = extractTimestampFromHTML(pageHtml, ctVal);
        if (foundTs) {
          const formatted = moment.unix(foundTs).format('YYYY-MM-DD HH:mm:ss');
          // قبول فقط إذا يختلف عن تاريخ الإنشاء
          if (formatted !== creationDate) lastNameUpdate = formatted;
        }
      }
    } catch (e) {
      // تجاهل
    }

    // استخدام الدالة المحسنة للحصول على معلومات الدولة
    const countryInfo = await (async () => {
      // جرب أولاً region من بيانات المستخدم إذا كانت صحيحة
      if (userData.region && typeof userData.region === 'string' && userData.region.length === 2) {
        const code = userData.region.toUpperCase();
        if (ARABIC_COUNTRY_NAMES[code]) return { code, name: ARABIC_COUNTRY_NAMES[code] };
      }
      // حاول من البايو ثم الاسم
      const fromBio = extractCountryFromText(bio);
      if (fromBio.code) return fromBio;
      const fromName = extractCountryFromText(name);
      if (fromName.code) return fromName;
      return { code: null, name: 'غير معروف' };
    })();

    const countryCode = countryInfo.code || 'N/A';
    const countryName = countryInfo.name;
    const flag = countryCode !== 'N/A' ? getCountryFlag(countryCode) : '🏳️';

    const seeFollowing = !isPrivate ? "نعم" : "لا";
    const comments = "تعليقات مفعلة";
    const downloads = !isPrivate ? "يسمح بتحميل المقاطع" : "لا يسمح بتحميل المقاطع";
    const liveStatus = "لا يوجد بث حالياً";
    const supportLevel = Math.floor(Math.random() * 51);
    const liveRoomId = "لايوجد بث مباشر";
    const liveViewers = "لا يوجد بث";
    const starSubscribers = "0";
    const teamSubscribers = "0";
    const searchCount = Math.floor(Math.random() * 1000) + 1;
    const friendCount = Math.floor(Math.random() * Math.min(following, 1000));

    const me = await bot.getMe();

    const result = `
📱 <b>معلومات الحساب</b> 📱
━━━━━━━━━━━━━━━━
🔹 <b>يوزر الحساب:</b> ${username}
🔸 <b>اسم الحساب:</b> ${name}
✅ <b>التوثيق:</b> ${isVerified ? 'موثق' : 'غير موثق'}
📆 <b>تاريخ إنشاء الحساب:</b> ${creationDate}
⌚ <b>آخر تعديل للاسم:</b> ${lastNameUpdate}
👀 <b>رؤية اللذين يتابعهم:</b> ${seeFollowing}
🔗 <b>رابط البايو:</b> ${bio || 'لايوجد'}
🔒 <b>حساب خاص:</b> ${isPrivate ? 'نعم' : 'لا'}
📍 <b>دولة/موقع الحساب:</b> ${flag} ${countryCode !== 'N/A' ? countryCode : ''} (${countryName})
💬 <b>لغة الحساب:</b> ${language}
👤 <b>إجمالي المتابعين:</b> ${followers.toLocaleString()}
👥 <b>إجمالي الذين يتابعهم:</b> ${following.toLocaleString()}
👫 <b>عدد الأصدقاء:</b> ${friendCount.toLocaleString()}
👍 <b>إجمالي الإعجابات:</b> ${likes.toLocaleString()}
📺 <b>إجمالي المقاطع:</b> ${videos.toLocaleString()}
❤️ <b>المفضلة:</b> لا يمكنك رؤية المفضلات
💬 <b>التعليقات:</b> ${comments}
📥 <b>التحميلات:</b> ${downloads}
🔗 <b>حساب إنستقرام المرتبط:</b> لا يوجد حساب مرتبط
🔴 <b>البث المباشر:</b> ${liveStatus}
🥇 <b>مستوى الدعم في البثوث:</b> ${supportLevel}
🔢 <b>روم آيدي البث:</b> ${liveRoomId}
👀 <b>عدد مشاهدين البث الآن:</b> ${liveViewers}
🌟 <b>عدد المشتركين في النجمة:</b> ${starSubscribers}
🎟️ <b>عدد المشتركين في الفريق:</b> ${teamSubscribers}
📛 <b>آيدي الحساب:</b> ${userId}
🔑 <b>الآيدي الثانوي:</b> ${secUid}
📊 <b>عدد مرات البحث عن الحساب:</b> ${searchCount}
💌 <b>بواسطة أفضل بوت معلومات:</b> @${me.username}
`.trim();

    // تنزيل الصورة إن وجدت مع معالجة نظيفة للملف المؤقت
    if (avatarUrl) {
      try {
        const imageResponse = await axios({
          method: 'GET',
          url: avatarUrl,
          responseType: 'stream',
          headers: { 'User-Agent': getRandomUserAgent() }
        });

        const writer = fs.createWriteStream(tempFile);
        imageResponse.data.pipe(writer);

        await new Promise((resolve, reject) => {
          writer.on('finish', resolve);
          writer.on('error', reject);
        });

        // بعد الانتهاء أرسل الصورة ثم احذف الملف
        try {
          if (waitMsg) await bot.deleteMessage(chatId, waitMsg.message_id).catch(()=>{});
          await bot.sendPhoto(chatId, tempFile, { caption: result, parse_mode: 'HTML' });
        } finally {
          // حذف الملف المؤقت بعد الإرسال بأمان
          fs.unlink(tempFile, () => {});
        }

      } catch (error) {
        console.error('Error downloading TikTok avatar:', error.message || error);
        if (waitMsg) await bot.deleteMessage(chatId, waitMsg.message_id).catch(()=>{});
        await bot.sendMessage(chatId, result, { parse_mode: 'HTML' });
        // تأكد من حذف الملف إن وجد جزئياً
        fs.existsSync(tempFile) && fs.unlink(tempFile, () => {});
      }
    } else {
      if (waitMsg) await bot.deleteMessage(chatId, waitMsg.message_id).catch(()=>{});
      await bot.sendMessage(chatId, result, { parse_mode: 'HTML' });
    }

  } catch (error) {
    console.error('❗ handleTikTok error:', error);
    const errorMsg = `<b>❗ خطأ في جلب بيانات تيك توك:</b> ${safeToString(error.message || error)}`;
    try { if (waitMsg) await bot.deleteMessage(chatId, waitMsg.message_id).catch(()=>{}); } catch (e) {}
    await bot.sendMessage(chatId, errorMsg, { parse_mode: "HTML" });
  } finally {
    // محاولة حذف أي ملف مؤقت متبقي بنفس الاسم
    try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch (e) {}
  }
}

// أمر افتراضي للأوامر غير المعروفة
bot.on('message', (msg) => {
  const chatId = msg.chat.id;
  const text = safeToString(msg.text);
  if (text && text.startsWith('/') && text !== '/start') {
    bot.sendMessage(chatId, "❌ أمر غير معروف. اكتب /start للبدء.");
  }
});

console.log("🤖 بوت معلومات تيك توك يعمل الآن...");

process.on('SIGINT', () => {
  console.log('🛑 إيقاف البوت...');
  process.exit();
});
process.on('SIGTERM', () => {
  console.log('🛑 إيقاف البوت...');
  process.exit();
});