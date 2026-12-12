import { CapacitorUpdater } from "@capgo/capacitor-updater";
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, EmailAuthProvider,
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  linkWithCredential, deleteUser, sendEmailVerification, reload, signOut
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {
  getFirestore, doc, runTransaction, getDoc, setDoc,
  collection, addDoc, query, orderBy, onSnapshot, serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBBkETYwXgVe-guzcJXkGwNp0C9ab4Mhqs",
  authDomain: "watsapp-othmane.firebaseapp.com",
  projectId: "watsapp-othmane",
  storageBucket: "watsapp-othmane.firebasestorage.app",
  messagingSenderId: "509633790692",
  appId: "1:509633790692:web:f672869edf927a8b11e2f1"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
auth.languageCode = "ar";

const form = document.getElementById("registrationForm");
const screen = document.getElementById("registrationScreen");
const submit = document.getElementById("regSubmit");

let registrationInProgress = false;
let activeChatId = null;
let unsubscribeChat = null;

function message(text) {
  alert(text);
}

function normalizePhone() {
  const country = document.getElementById("regCountry").value;
  let phone = document.getElementById("regPhone").value.trim();
  if (!phone) return "";
  phone = phone.replace(/[\s()-]/g, "");
  if (country === "+212" && phone.startsWith("0")) phone = phone.slice(1);
  return country + phone;
}

function validUsername(username) {
  return /^[a-z0-9_.-]{3,25}$/.test(username);
}



onAuthStateChanged(auth, async user => {
  if (registrationInProgress) return;

  if (!user || user.isAnonymous) {
    screen.style.display = "flex";

    if (user?.isAnonymous) {
      try {
        const snap = await getDoc(doc(db, "users", user.uid));
        if (snap.exists()) {
          const data = snap.data();
          document.getElementById("regName").value = data.name || "";
          document.getElementById("regUsername").value = data.username || "";
          document.getElementById("regPhone").value =
            (data.phone || "").replace(/^\+\d{1,3}/, "");
        }
      } catch (e) {
        console.warn("Profile prefill:", e);
      }
    }
    return;
  }

  try {
    const profile = await getDoc(doc(db, "users", user.uid));
    screen.style.display = profile.exists() ? "none" : "flex";
  } catch (error) {
    console.error("Auth state:", error);
    screen.style.display = "flex";
  }
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  event.stopImmediatePropagation();
  if (registrationInProgress) return;

  const email = document.getElementById("regEmail").value.trim().toLowerCase();
  const name = document.getElementById("regName").value.trim();
  const username = document.getElementById("regUsername").value.trim().toLowerCase().replace(/^@/, "");
  const password = document.getElementById("regPassword").value;
  const loginMode = window.authLoginMode === true;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    message("دخل Gmail صحيح.");
    return;
  }
  if (password.length < 8) {
    message("كلمة المرور خاصها تكون 8 أحرف على الأقل.");
    return;
  }
  if (!loginMode) {
    if (!validUsername(username)) {
      message("اسم المستخدم خاصو يكون من 3 حتى 25 حرف.");
      return;
    }
    if (name.length < 2 || name.length > 60) {
      message("الاسم خاصو يكون بين 2 و60 حرف.");
      return;
    }
    if (!document.getElementById("regTerms").checked) {
      message("خاصك توافق على شروط الاستخدام.");
      return;
    }
  }

  registrationInProgress = true;
  submit.disabled = true;
  submit.textContent = loginMode ? "جاري تسجيل الدخول..." : "جاري إنشاء الحساب...";

  try {
    if (!loginMode) {
      const usernameRef = doc(db, "usernames", username);
      const existing = await getDoc(usernameRef);
      if (existing.exists()) throw new Error("USERNAME_TAKEN");

      const result = await createUserWithEmailAndPassword(auth, email, password);
      const user = result.user;

      localStorage.setItem("pendingGmailProfile", JSON.stringify({
        uid: user.uid,
        name,
        username,
        phone: normalizePhone(),
        language: document.getElementById("regLanguage").value
      }));

      await sendEmailVerification(user);
      await signOut(auth);

      message("صيفطنا رابط تأكيد إلى Gmail ديالك. حل الرسالة واضغط على الرابط، ومن بعد رجع للتطبيق وسجل الدخول بنفس Gmail وكلمة المرور.");
      return;
    }

    const result = await signInWithEmailAndPassword(auth, email, password);
    const user = result.user;
    await reload(user);

    if (!user.emailVerified) {
      await sendEmailVerification(user);
      await signOut(auth);
      message("البريد الإلكتروني مازال ما تأكدش. صيفطنا ليك رابط التأكيد من جديد. راجع Gmail.");
      return;
    }

    const profileRef = doc(db, "users", user.uid);
    const profileSnap = await getDoc(profileRef);

    if (!profileSnap.exists()) {
      const pendingText = localStorage.getItem("pendingGmailProfile");
      if (!pendingText) {
        await signOut(auth);
        throw new Error("PROFILE_NOT_FOUND");
      }

      const pending = JSON.parse(pendingText);
      if (pending.uid !== user.uid) {
        await signOut(auth);
        throw new Error("PROFILE_NOT_FOUND");
      }

      const usernameRef = doc(db, "usernames", pending.username);
      const publicRef = doc(db, "publicProfiles", user.uid);

      await runTransaction(db, async transaction => {
        const usernameSnap = await transaction.get(usernameRef);
        if (usernameSnap.exists() && usernameSnap.data().uid !== user.uid) {
          throw new Error("USERNAME_TAKEN");
        }

        const profile = {
          name: pending.name,
          username: pending.username,
          phone: pending.phone || "",
          language: pending.language
        };

        transaction.set(profileRef, profile);
        transaction.set(publicRef, profile);
        transaction.set(usernameRef, { uid: user.uid });
      });

      localStorage.removeItem("pendingGmailProfile");
    }

    screen.style.display = "none";
    message("مرحبا بك، تم تسجيل الدخول بنجاح.");

  } catch (error) {
    console.error("Authentication:", error);

    if (error.message === "USERNAME_TAKEN") {
      message("اسم المستخدم مستعمل من قبل. اختار اسماً آخر.");
    } else if (error.message === "PROFILE_NOT_FOUND") {
      message("ما لقيناش الملف الشخصي المرتبط بهذا الحساب.");
    } else if (error.code === "auth/operation-not-allowed") {
      message("فعّل Email/Password من Firebase Authentication.");
    } else if (error.code === "auth/email-already-in-use") {
      message("هاد Gmail مسجل من قبل. استعمل تسجيل الدخول.");
    } else if (error.code === "auth/invalid-credential" ||
               error.code === "auth/wrong-password" ||
               error.code === "auth/user-not-found") {
      message("Gmail أو كلمة المرور غير صحيحة.");
    } else if (error.code === "auth/weak-password") {
      message("كلمة المرور ضعيفة.");
    } else {
      message("تعذر إتمام العملية: " + (error.code || error.message));
    }
  } finally {
    registrationInProgress = false;
    submit.disabled = false;
    submit.textContent = window.authLoginMode ? "تسجيل الدخول" : "إنشاء الحساب";
  }
}, true);

/* البحث عن المستخدمين */
window.searchRegisteredUser = async function () {
  const input = document.getElementById("userSearchInput");
  const resultBox = document.getElementById("userSearchResult");
  const username = input.value.trim().toLowerCase().replace(/^@/, "");
  resultBox.textContent = "";

  if (!auth.currentUser || auth.currentUser.isAnonymous) {
    resultBox.textContent = "خاصك تسجل الدخول أولاً.";
    return;
  }
  if (!validUsername(username)) {
    resultBox.textContent = "دخل اسم مستخدم صحيح.";
    return;
  }

  resultBox.textContent = "كنقلبو على المستخدم...";

  try {
    const usernameSnap = await getDoc(doc(db, "usernames", username));
    if (!usernameSnap.exists()) {
      resultBox.textContent = "ما لقيناش مستخدم بهاد الاسم.";
      return;
    }

    const uid = usernameSnap.data().uid;
    if (uid === auth.currentUser.uid) {
      resultBox.textContent = "هاد اسم المستخدم ديالك.";
      return;
    }

    const profileSnap = await getDoc(doc(db, "publicProfiles", uid));
    if (!profileSnap.exists()) {
      resultBox.textContent = "الملف الشخصي غير موجود.";
      return;
    }

    const profile = profileSnap.data();
    const name = document.createElement("div");
    name.textContent = profile.name || "مستخدم";
    name.style.fontWeight = "bold";

    const handle = document.createElement("div");
    handle.textContent = "@" + profile.username;

    const phone = document.createElement("div");
    phone.textContent = "📞 " + (profile.phone || "غير متوفر");
    phone.style.marginTop = "7px";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "فتح المحادثة";
    button.style.cssText =
      "display:block;margin-top:12px;padding:12px;background:#25d366;color:#063b2b;border:0;border-radius:10px;font-weight:bold";
    button.onclick = () => window.openPrivateChat(uid, profile.name || "مستخدم");

    resultBox.replaceChildren(name, handle, phone, button);
  } catch (error) {
    console.error("Search:", error);
    resultBox.textContent = "وقع مشكل فالبحث. حاول مرة أخرى.";
  }
};

/* فتح محادثة خاصة */
window.openPrivateChat = async function(uid, name) {
  if (!auth.currentUser || auth.currentUser.isAnonymous ||
      !uid || uid === auth.currentUser.uid) {
    message("ما يمكنش فتح هاد المحادثة.");
    return;
  }

  try {
    const participants = [auth.currentUser.uid, uid].sort();
    const chatId = participants.join("_");
    const chatRef = doc(db, "chats", chatId);
    const chatSnap = await getDoc(chatRef);

    if (!chatSnap.exists()) {
      await setDoc(chatRef, {
        createdBy: auth.currentUser.uid,
        participants
      });
    }

    activeChatId = chatId;
    window.activeChatId = chatId;
    document.getElementById("conversation").style.display = "flex";
    document.querySelector("#conversation header span").textContent = name;

    if (unsubscribeChat) unsubscribeChat();

    const messagesRef = collection(db, "chats", chatId, "messages");
    const messagesQuery = query(messagesRef, orderBy("createdAt", "asc"));

    unsubscribeChat = onSnapshot(messagesQuery, snapshot => {
      const box = document.getElementById("messages");
      box.innerHTML = "";

      snapshot.forEach(item => {
        const data = item.data();
        const row = document.createElement("div");
        row.style.cssText =
          "padding:10px;margin:7px;background:" +
          (data.senderId === auth.currentUser.uid ? "#075e54" : "#263b43") +
          ";border-radius:10px;max-width:85%;overflow-wrap:anywhere";

        const content = document.createElement("div");
        content.textContent = data.text || "";
        row.appendChild(content);

        const time = document.createElement("small");
        time.style.cssText = "display:block;text-align:left;opacity:.7;margin-top:5px";
        time.textContent = data.createdAt?.toDate
          ? data.createdAt.toDate().toLocaleTimeString("ar-MA", {
              hour: "2-digit", minute: "2-digit"
            })
          : "الآن";

        row.appendChild(time);
        box.appendChild(row);
      });
      box.scrollTop = box.scrollHeight;
    }, error => {
      console.error("Messages listener:", error);
      message("تعذر تحميل الرسائل. تحقق من قواعد Firestore.");
    });
  } catch (error) {
    console.error("Open chat:", error);
    message("ما قدرناش نفتحو المحادثة: " + (error.code || error.message));
  }
};

/* إرسال الرسائل النصية */
window.sendChatMessage = async function(text) {
  if (!auth.currentUser || auth.currentUser.isAnonymous || !activeChatId) {
    throw new Error("اختار مستخدماً وافتح المحادثة أولاً.");
  }

  const cleanText = String(text || "").trim();
  if (!cleanText || cleanText.length > 5000) {
    throw new Error("الرسالة فارغة أو طويلة بزاف.");
  }

  await addDoc(collection(db, "chats", activeChatId, "messages"), {
    senderId: auth.currentUser.uid,
    text: cleanText,
    createdAt: serverTimestamp()
  });
};

/* Capgo */
try {
  Promise.resolve(CapacitorUpdater.notifyAppReady())
    .then(() => console.info("OTHMAN: App ready"))
    .catch(error => console.warn("OTA:", error));
} catch (error) {
  console.warn("OTA:", error);
}
