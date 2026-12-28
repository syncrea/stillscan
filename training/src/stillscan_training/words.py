"""Everyday words in several languages. Texts made from them mean nothing and name nobody."""

import random

VOCABULARY = {
    "english": "the a of and to with for from over under house river table paper garden window "
    "morning light summer winter street market letter answer question number account payment order "
    "delivery service quality price total amount date place person member travel station bridge "
    "quiet green small large early later again always between during however please thank report",
    "german": "der die das und mit für von über unter Haus Fluss Tisch Papier Garten Fenster Morgen "
    "Licht Sommer Winter Strasse Markt Brief Antwort Frage Nummer Konto Zahlung Bestellung "
    "Lieferung Leistung Qualität Preis Gesamt Betrag Datum Ort Mitglied Reise Bahnhof Brücke ruhig "
    "grün klein gross früh später wieder immer zwischen während jedoch bitte danke Bericht",
    "french": "le la les et avec pour de sur sous maison rivière table papier jardin fenêtre matin "
    "lumière été hiver rue marché lettre réponse question numéro compte paiement commande livraison "
    "service qualité prix total montant date lieu membre voyage gare pont calme vert petit grand "
    "tôt encore toujours entre pendant cependant merci rapport",
    "italian": "il la gli e con per di sopra sotto casa fiume tavolo carta giardino finestra mattina "
    "luce estate inverno strada mercato lettera risposta domanda numero conto pagamento ordine "
    "consegna servizio qualità prezzo totale importo data luogo membro viaggio stazione ponte verde "
    "piccolo grande presto ancora sempre tra durante grazie rapporto",
    "spanish": "el la los y con para de sobre bajo casa río mesa papel jardín ventana mañana luz "
    "verano invierno calle mercado carta respuesta pregunta número cuenta pago pedido entrega "
    "servicio calidad precio total importe fecha lugar miembro viaje estación puente verde pequeño "
    "grande temprano siempre entre durante gracias informe",
    "polish": "dom rzeka stół papier ogród okno poranek światło lato zima ulica rynek list odpowiedź "
    "pytanie numer konto płatność zamówienie dostawa usługa jakość cena suma kwota data miejsce "
    "podróż dworzec most zielony mały duży wcześnie później zawsze między podczas proszę dziękuję",
    "russian": "дом река стол бумага сад окно утро свет лето зима улица рынок письмо ответ вопрос "
    "номер счёт оплата заказ доставка услуга качество цена итого сумма дата место поездка вокзал "
    "мост зелёный малый большой рано позже всегда между пожалуйста спасибо отчёт",
    "greek": "σπίτι ποτάμι τραπέζι χαρτί κήπος παράθυρο πρωί φως καλοκαίρι χειμώνας δρόμος αγορά "
    "γράμμα απάντηση ερώτηση αριθμός λογαριασμός πληρωμή παραγγελία παράδοση υπηρεσία ποιότητα τιμή "
    "σύνολο ποσό ημερομηνία τόπος ταξίδι σταθμός γέφυρα πράσινο μικρό μεγάλο πάντα ευχαριστώ",
    "japanese": "家 川 机 紙 庭 窓 朝 光 夏 冬 通り 市場 手紙 返事 質問 番号 口座 支払い 注文 配達 "
    "サービス 品質 価格 合計 金額 日付 場所 旅行 駅 橋 静か 緑 小さい 大きい いつも ありがとう 報告",
    "chinese": "房子 河流 桌子 纸张 花园 窗户 早晨 光线 夏天 冬天 街道 市场 信件 回答 问题 号码 账户 "
    "付款 订单 送货 服务 质量 价格 总计 金额 日期 地点 旅行 车站 桥梁 安静 绿色 小 大 总是 谢谢 报告",
    "devanagari": "घर नदी मेज कागज बगीचा खिड़की सुबह रोशनी गर्मी सर्दी सड़क बाजार पत्र उत्तर प्रश्न संख्या "
    "खाता भुगतान आदेश सेवा गुणवत्ता मूल्य कुल राशि तारीख स्थान यात्रा स्टेशन पुल हरा छोटा बड़ा धन्यवाद",
}
SCRIPTS = {
    "russian": "cyrillic",
    "greek": "greek",
    "japanese": "japanese",
    "chinese": "chinese",
    "devanagari": "devanagari",
}
_WORDS = {language: text.split() for language, text in VOCABULARY.items()}
_SYLLABLES = "ba ko ri ven tal mo su lin dra fe nor pil qua zem ho gri".split()


def script_of(language: str) -> str:
    return SCRIPTS.get(language, "latin")


def words(rng: random.Random, language: str, count: int) -> str:
    chosen = rng.choices(_WORDS[language], k=count)
    if language in ("japanese", "chinese"):
        return "".join(chosen)
    text = " ".join(chosen)
    return text[:1].upper() + text[1:]


def sentence(rng: random.Random, language: str) -> str:
    return words(rng, language, rng.randint(5, 14)) + (
        "。" if language in ("japanese", "chinese") else "."
    )


def paragraph(rng: random.Random, language: str, sentences: int) -> str:
    return " ".join(sentence(rng, language) for _ in range(sentences))


def invented_name(rng: random.Random) -> str:
    """A made-up word built from syllables, so no real person or company is meant."""
    return "".join(rng.choices(_SYLLABLES, k=rng.randint(2, 3))).capitalize()


def number(rng: random.Random, digits: int) -> str:
    return "".join(rng.choices("0123456789", k=digits))


def amount(rng: random.Random) -> str:
    return f"{rng.randint(1, 4999):,}.{rng.randint(0, 99):02d}".replace(",", rng.choice(["'", ""]))


def date(rng: random.Random) -> str:
    return f"{rng.randint(1, 28):02d}.{rng.randint(1, 12):02d}.{rng.randint(2001, 2035)}"
