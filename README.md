# Moon - Matching Helper — 2.1.9

One Tampermonkey script for payment reviews, Client History, withdrawals, Dashboard Calculator, and Jira cancellation drafts.

## Operators: update to 2.1.9

1. In Tampermonkey, check for updates on your existing **Moon - Matching Helper** entry. You can also open the [install/update link](https://raw.githubusercontent.com/akintomoon/Matching-Doc-Helper/main/matching-ticket.user.js). Update the same entry to keep your saved connection. If you installed the private 2.1.4 build with updates disabled, replace the code in that entry with the new script instead of adding a second copy.
2. Refresh MovePay. In **Withdrawals → Сбор выводов**, choose the creation dates, click **Собрать**, then **Сверить с Джиры Тест**. The collector includes **Closed with balance** only. Dashboard Calculator still counts **Open** and **Partly paid**. Review **Пропустить (K)** and **Выделить красным в A** before saving. On save, Column K matches are never added or updated; existing matches in Column A are highlighted red without changing their values.
3. If the helper cannot confirm Column K or reports an outdated Apps Script, stop and ask the withdrawal receiver owner to update the deployment. Do not use an older collector to bypass this check. Dashboard Calculator and Payment reviews do not depend on this withdrawal receiver.

## Payment reviews: Client History

- The buttons stay on one row at their normal sizes. **Обновить** is the former **100** button: it reloads page 1 with 100 rows and preserves the current filters.
- **История клиента** expands below the toolbar. Enter an exact client ID and click **Найти**. Closing the panel clears the displayed results and ID.
- If you already use the private Client History pilot, leave its deployment unchanged. In **История клиента → Настройки**, enter the same Google Apps Script **/exec** link and your authorized Google Sheets link. Disable the separate Client History userscript if you no longer want its floating button. Do not change the main helper's connection settings.
- For an authorized operator setting up a private pilot, use the separate [Client History Apps Script template](client-history/Code.gs) and [read-only manifest](client-history/appsscript.json) in a standalone project. Deploy as a web app with **Only myself** and **User accessing the web app**; use only a Google account with permission to the workbook. Do not deploy to Anyone or copy this into a withdrawal or payment-reviews receiver. A personal deployment does not grant access to other operators.
- Open the private **/exec** link in the same browser profile to verify Google sign-in, then try a known ID in the widget. If the lookup fails, report the error code, not client details. A match in **Заблокированные** is a historical record, not proof a client is still blocked.

## Withdrawal receiver owner: one-time setup before rollout

1. Keep the withdrawal receiver separate from Payment reviews. Back up the current withdrawal Apps Script and note its existing spreadsheet ID and destination tab gid.
2. Replace the code with [Google-Sheets-Withdrawals.gs](Google-Sheets-Withdrawals.gs). Before running `setup`, replace `YOUR_SPREADSHEET_ID` with the existing value of `WITHDRAWAL_BOOK` and replace `-1` with the existing numeric `WITHDRAWAL_GID`. You can get both by opening the **Джиры Тест** tab: the spreadsheet ID is between `/d/` and `/edit`; the tab ID is the number after `gid=`. Keep the existing `MATCHING_SECRET` script property. Leave the Payment reviews project untouched.
3. In **Джиры Тест**, put the **Вывод** header in A and keep these other headers before K: **Статус**, **Проект**, **Айди из фундиста**, **Жира**, **Общая сумма**, **Выплаченная сумма**. **Зачислено?** is optional. Keep processed IDs as plain text in K, one per cell. An optional **Исключения** header can go in K1. Column K may be empty. Column A is always checked for duplicates. If K contains IDs, they are excluded by full token and by the shared numeric core of CSC tokens. Invalid entries still block saving.
4. Save the script, then run `setup` to check your sheet settings, headers, Column K, and the key. If you get “Set WITHDRAWAL_BOOK and WITHDRAWAL_GID,” check step 2. Deploy a new version of the **existing** withdrawal web app to keep the same `/exec` URL. Only the owner does this; operators should not need to re-enter their keys. The 2.1.8 Tampermonkey update alone does not fix the old receiver’s empty-K error.
5. The receiver can fill safe empty withdrawal slots in the current section that already contain plain text in **Жира**, without changing that text. It does not reuse rows with existing Jira links, formulas in the relevant cells, or other withdrawal data.
6. Open **Сбор выводов → Сверить с Джиры Тест** without collecting rows to check the K count and existing A matches without changing the sheet. Start with a read-only preview before the first save.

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
