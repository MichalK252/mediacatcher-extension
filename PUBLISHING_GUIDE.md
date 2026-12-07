# Jak opublikować wtyczkę w Chrome Web Store (oraz Edge / Firefox)

Poniżej znajduje się kompletny przewodnik publikacji wtyczki **MediaCatcher** krok po kroku — od przygotowania paczki `.zip`, przez wymagania formalne Google, aż po przejście weryfikacji (*review*).

---

## 1. Przygotowanie paczki `.zip` do publikacji

W paczce wysyłanej do Chrome Web Store powinny znaleźć się **tylko pliki potrzebne do działania wtyczki** (bez folderów `tests/`, `scripts/`, `dist/`, `.git` ani plików `.md`):
- `manifest.json`
- `icons/` (`icon16.png`, `icon32.png`, `icon48.png`, `icon128.png`)
- `src/` (`background/`, `content/`, `popup/`, `shared/`)

Gotową paczkę wygenerujesz poleceniem:
```bash
python scripts/package_extension.py
```
Plik wynikowy powstanie w `dist/mediacatcher-v1.0.0.zip`.

---

## 2. Rejestracja konta dewelopera Chrome Web Store

1. Wejdź na [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole).
2. Zaloguj się na konto Google (najlepiej dedykowane konto projektowe/firmowe).
3. Opłać jednorazową opłatę rejestracyjną (**5 USD**).
4. W zakładce **Account** uzupełnij dane kontaktowe i zweryfikuj adres e-mail (wymagane przed pierwszą publikacją).

---

## 3. Wymagane materiały graficzne i opisowe

Zanim wyślesz paczkę do recenzji, przygotuj:
- **Ikona sklepu:** `128x128 px` (PNG, mamy już w `icons/icon128.png`).
- **Zrzuty ekranu (min. 1, maks. 5):** rozmiar dokładnie `1280x800 px` lub `640x400 px` (PNG lub JPEG bez kanału alfa — zrób np. zrzut otwartego popupu wtyczki na przykładowej stronie).
- **Mały kafelek promocyjny (opcjonalny, ale zalecany):** `440x280 px` (PNG lub JPEG).
- **Polityka prywatności (Privacy Policy URL):**
  - Ponieważ wtyczka ma uprawnienia `<all_urls>` / `http://*/*`, `https://*/*`, `webRequest`, `storage`, Google wymaga podania publicznego linku do polityki prywatności (np. na GitHub Pages lub w repozytorium GitHub).
  - W polityce napisz jasno: wtyczka przetwarza adresy URL multimediów **wyłącznie lokalnie w pamięci przeglądarki**, nie zbiera danych osobowych, nie śledzi historii przeglądania i nie wysyła żadnych danych na zewnętrzne serwery.

---

## 4. Uzasadnienie uprawnień (Permission Justifications)

W formularzu **Privacy practices** w Developer Dashboard zostaniesz poproszony o uzasadnienie każdego uprawnienia z `manifest.json`. Możesz użyć poniższych opisów (po angielsku, bo w tym języku weryfikuje zespół Chrome Web Store):

- **`Single purpose` (Jeden cel):**
  > Detects publicly accessible images and HTML5 videos on the active web page and allows the user to download them on demand.
- **`downloads`:**
  > Required to save the user-selected image or video files to the user's Downloads folder.
- **`webRequest`:**
  > Used passively (read-only response headers) to detect media MIME types and file sizes of images and non-DRM progressive videos loaded dynamically on the current tab.
- **`storage`:**
  > Stores user preferences locally (hover button toggle, minimum image size filter, subfolder name) and temporary per-tab detected media lists in session storage.
- **`contextMenus`:**
  > Adds a right-click context menu option on images and videos so the user can download a single media item quickly.
- **`scripting`:**
  > Allows on-demand DOM scanning of tabs that were already open before the extension was installed or updated.
- **`host_permissions` (`http://*/*`, `https://*/*`):**
  > Allows the user to detect and download images and videos across any website they visit.

---

## 5. Ważne zasady Chrome Web Store (żeby nie dostać odrzucenia!)

1. **YouTube i DRM:**
   - Regulamin Chrome Web Store **zabrania** rozszerzeń umożliwiających pobieranie z YouTube oraz obchodzenie zabezpieczeń DRM (Widevine/EME).
   - MediaCatcher celowo nie omija DRM i pomija strumienie szyfrowane — warto podkreślić w opisie wtyczki, że służy do pobierania własnych lub publicznie dostępnych niechronionych zasobów oraz do celów edukacyjnych/archiwizacyjnych.
2. **Brak zdalnego kodu (MV3):**
   - Wszystkie skrypty muszą znajdować się wewnątrz paczki `.zip` (spełnione — brak zewnętrznych CDN i `eval`).
3. **Przejrzysta deklaracja danych:**
   - W sekcji **Data usage** zaznacz, że **nie zbierasz i nie sprzedajesz żadnych danych użytkowników**.

---

## 6. Publikacja w Microsoft Edge Add-ons i Firefox (opcjonalnie)

### Microsoft Edge Add-ons (za darmo — 0 USD)
1. Załóż konto w [Microsoft Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview).
2. Wyślij **dokładnie ten sam plik `.zip`** co do Chrome Web Store — Edge obsługuje w 100% Manifest V3 i `chrome.*` API.

### Mozilla Firefox Add-ons (AMO — za darmo)
Firefox również obsługuje Manifest V3, ale wymaga drobnych różnic w `manifest.json`:
1. Dodaj sekcję `browser_specific_settings.gecko.id` (np. `"mediacatcher@example.com"`).
2. W Firefoxie `background` w MV3 używa `"scripts": ["src/background/service-worker.js"]` zamiast samego `"service_worker"` (lub oba pola dla kompatybilności krzyżowej).
3. Zamiast `chrome.storage.session` upewnij się, że używasz wersji Firefoksa `>= 115`.
4. Wyślij paczkę na [addons.mozilla.org/developers](https://addons.mozilla.org/developers/).
