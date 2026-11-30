# Moon - Matching Helper — 2.1.0

One Tampermonkey script for Payment reviews → your configured Google Sheet, withdrawal time filters, Jira cancellation drafts, and optional BO VIP checks.

## Updating to 2.1.0

1. Update the existing Tampermonkey entry using [matching-ticket.user.js](https://raw.githubusercontent.com/akintomoon/Matching-Doc-Helper/main/matching-ticket.user.js), then refresh MovePay. The script name, namespace and saved Payment reviews connection stay the same.
2. On Withdrawals, open **Сбор выводов → Подключение таблицы** and enter the separate withdrawal web app URL ending in `/exec` provided by the receiver owner. The widget uses the key already saved in Payment reviews.
3. Choose **Last 12 hours**, **Last 24 hours**, or a custom **Created** range. Click **Собрать → Сверить с Джиры Тест**, review the changes, then click **Сохранить в Джиры Тест**.

The widget reads **Partly paid** and **Closed with balance** across all pages. Each appended batch runs from oldest to newest. Existing IDs are matched in place, ambiguous CSC and numeric aliases are flagged, and plain IDs are linked to their MovePay withdrawal pages. Rows with a Jira link keep their status, project and Jira entry. The receiver can fill a blank Fundist Merchant TX ID on those rows. **Проверить старые строки** checks up to 25 incomplete rows outside the current scan.

### Setup for the receiver owner

- Update the existing withdrawal Apps Script deployment using [Google-Sheets-Withdrawals.gs](Google-Sheets-Withdrawals.gs). Keep it separate from the review receiver. Copy the code into the withdrawal project and retain its configured spreadsheet ID and tab gid in `WITHDRAWAL_BOOK` and `WITHDRAWAL_GID`. The destination tab is **Джиры Тест**.
- The required headers are **Вывод | Статус | Проект | Айди из фундиста | Жира | Зачислено?**. The withdrawal project's `MATCHING_SECRET` script property uses the same value as the existing review project. Keep the key private.
- Run `setup` to check the destination and key, then deploy a new version of the existing withdrawal web app. Share the withdrawal `/exec` URL with operators through your usual internal channel.

## Previous update: 2.0.9

- СВЕРИТЬ has a compact layout with Payee, deposit and phone-comparison sections separated by lines. Text is one pixel smaller and information sits closer to the receipt.
- Deposit Merchant TX ID (ФУН) loads alongside Processed (UTC) in the background. Payee auto-expansion and SHOW IN FULL remain enabled.
- Payee and receipt phone-number comparison lines remain visible. Escape closes the panel when the page has keyboard focus; the browser's embedded PDF viewer may capture Escape while focused.
- Update the existing Tampermonkey entry and refresh MovePay. Saved keys remain unchanged; no Google Apps Script update is needed. Withdrawal functionality is unchanged in this release.

## Previous update: 2.0.8

- Withdrawal cancellation drafts now read Approved amount into Actual withdrawal amount, ignoring the difference badge beneath it. Older pages using Paid are still supported.
- CSC withdrawal tokens use their middle numeric component for the Jira PSP token and transaction link. Both cancellation buttons support these withdrawal pages.
- Update the existing Tampermonkey script and refresh MovePay. No new Google Apps Script deployment or connection-key entry is needed when updating from 2.0.7.

## Previous update: 2.0.7

- Support numeric and text withdrawal tokens, including CSC-prefixed tokens, without truncating them. The receiver accepts the same token formats and preserves duplicate detection.
- СВЕРИТЬ now displays Amount to pay below the Payee information.
- Update the existing Tampermonkey entry and refresh MovePay. Saved connection settings are preserved. No calculator is included.
- Receiver owner: if you already deployed the receiver supplied with 2.0.7-beta.1, no further receiver update is needed. Otherwise update the withdrawal validation using Google-Sheets.gs and deploy a new version of the existing deployment. Preserve your TARGET_ID, TARGET_TAB, header configuration, MATCHING_SECRET and /exec URL. Other operators do not need to redeploy or re-enter keys.

## Previous update: 2.0.6

- Drag either widget by its title bar. Payment reviews now has a collapse button.
- ЧЕК+ФУН replaces ПРОВЕРИТЬ; the separate 100 button sets review page size while preserving filters.
- Comparison retains the wide receipt preview without the expand button.
- Processed (UTC) loads from the deposit transaction in a hidden frame after the comparison panel opens. It is labelled as processed time, not assumed to be creation time. If loading fails, the panel reports it.
- Update your existing installation and refresh MovePay. Saved connection settings remain unchanged.

## Previous update: 2.0.5

- Fix collapsed Payee selection by clicking its inner label rather than its non-interactive wrapper; retry briefly while it renders. SHOW IN FULL remains automatic.
- ПРОВЕРИТЬ only opens receipt and Fundist in background tabs next to MovePay (receipt first visually). It no longer opens the comparison panel.
- СВЕРИТЬ alone opens the panel. Payee data refreshes as it becomes available.
- Wider receipt preview with Развернуть чек / свойства PDF: hide the comparison column, then use the PDF viewer's ⋮ → Document properties menu. The script cannot directly control the browser's PDF menu.
- Update the same installed entry and refresh MovePay. Connection settings and Google receiver remain unchanged.

## Previous update: 2.0.4

- ПРОВЕРИТЬ opens a comparison panel on MovePay and appends two background tabs: receipt on the left, Fundist on the right. MovePay keeps focus.
- СВЕРИТЬ opens just the panel without creating extra tabs. ФУНДИСТ alone still opens the backoffice in front.
- The panel displays Recipient name, Phone number and Bank in large text beside an embedded receipt preview.
- Paste the receipt recipient phone into the comparison field. Formatting (+, spaces, brackets, hyphens) is ignored; differing digits are highlighted. Masked, partial or invalid numbers never confirm a match. Leading 8 and 7 are not silently treated as equal. Name and bank are visual checks only.
- If Payee was still loading, use Обновить данные Payee. The panel closes if the reservation changes.
- Some receipt hosts or PDF viewers may block embedding. Use Открыть чек отдельно when the preview is blank. No external OCR service is used, and comparison data is not saved or sent to Google Sheets.
- Update the existing entry, then refresh MovePay. Document keys and connection settings are preserved; no Google receiver changes.

## Previous update: 2.0.3

- Larger green **ФУНДИСТ** button: copies the client ID and opens their backoffice.
- Yellow **ПРОВЕРИТЬ** button beside it: opens the current reservation receipt in a background tab, then activates Fundist. It does not compare receipt details automatically.
- If the receipt link is missing or ambiguous, the helper reports the problem instead of opening an unrelated receipt.
- Update the existing Tampermonkey entry and refresh MovePay. Your document URL, key and drafts remain saved; no Google receiver changes are needed.

## Previous update: 2.0.2

Update the existing **Moon - Matching Helper** entry in Tampermonkey, then refresh MovePay. Saved document URL, connection key and drafts are preserved. No Google Apps Script changes or redeployment are needed for this update.

- Cat aliases: cat, cc, Cat casino and Cat casino (cc) open the Cat backoffice, including optional withdrawal VIP checks.
- Opening a reservation expands Payee and clicks SHOW IN FULL within that section once per rendered control and reservation.

## Initial merged-version setup: Google receiver (owner only)

1. In the destination sheet, check columns A–G: Тикеты в онхолде, Айди вывода, Айди депозита, Заявка хаба, Айди клиента, Проект, Сумма. If a manual checkbox was in G, move it to H. Columns H onward are preserved.
2. Open the Apps Script project used by the existing widget. Back up its code and note its TARGET_ID and TARGET_TAB values.
3. Replace the code with Google-Sheets.gs from this repository. Replace YOUR_SPREADSHEET_ID and YOUR_SHEET_TAB_NAME with those existing values. The tab name means the bottom sheet tab, not the document title TEST.
4. Save. Keep the existing MATCHING_SECRET Script Property, project, and connection key.
5. Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy. Keep the existing execution/access settings and /exec URL.

## Update the existing userscript

[Install/update](https://raw.githubusercontent.com/akintomoon/Matching-Doc-Helper/main/matching-ticket.user.js)

1. Open the existing **MovePay — Ticket to TEST** script in the Tampermonkey editor, replace its entire contents with matching-ticket.user.js, and save. It will be renamed **Moon - Matching Helper**, version **2.0.1**. Updating the existing entry preserves its connection settings. Do not install a second copy through the Raw link for this rename; a changed name can be treated as a different script. The namespace and GitHub update URLs remain unchanged.
2. Accept the added Jira/backoffice site permissions if prompted.
3. Disable the separate **Matching Doc Helper — Withdrawals** and old **MovePay Withdrawals — Today** scripts. Leave only the merged helper enabled.
4. Refresh MovePay; start new Jira drafts and VIP checks rather than reusing old tabs.

## Verify

- Payment reviews: open one reservation. The preview now includes Сумма. Amount to pay `1,000.00 RUB` becomes `1000`; fractional amounts are retained without currency or thousands separators. GO writes A–G.
- Test a new reservation/ticket combination: existing rows are deduplicated and are not backfilled.
- Withdrawals: the Time/cancellation widget appears on withdrawal pages. The partial and full cancellation popups retain their different fields. Jira tickets are filled but never automatically submitted.
- VIP remains optional: open the BO check from the popup, wait for its result, then return to MovePay. Exact VIP → Yes; a readable tag list without VIP → No. Manual selection remains available.

## New operators

Install Tampermonkey, use the install link, then click ⚙ on Payment reviews. Enter the team's existing /exec URL and connection key privately. Each operator configures their browser once; only the owner deploys the receiver.

## Privacy and compatibility

Do not publish a real connection key, deployment URL, or configured receiver. Google-Sheets.gs in this repository has configuration placeholders. Updating the same installed script preserves the connection and ticket draft. Installing a separate copy may not.

The modules use separate routes and element IDs. Review observers/settings run only on MovePay. Jira and BO routines run on their respective domains. Kent checks still open boadmin; the old Kent domain is accepted as an alias.

Duplicates use the ticket, withdrawal, deposit, and reservation combination. Header mismatches block writes. The helper reports an outdated receiver rather than silently claiming Сумма was saved. Deploy the receiver before updating operators.

## Validation

Local tests cover amount parsing, seven-column writes, validation, headers, locking, duplicate checks, preservation of H onward, withdrawal calculations/dates, and BO client matching. The VIP selector was tested live on R7 and Kent. The merged installation and new deployment still require a live first save.
