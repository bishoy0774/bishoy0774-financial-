PAYDAY LEDGER - setup guide
===========================
The app is 9 files: index.html, styles.css, app.js, calc.js, sw.js,
manifest.webmanifest, icon-180.png, icon-192.png, icon-512.png

A. PUT IT ONLINE (pick one)

Option 1 - GitHub Pages (free, permanent; a computer is easiest)
 1. Create a free account at github.com and verify your email.
 2. New repository. Name it: ledger. Choose Public. Create.
 3. "uploading an existing file" (or Add file > Upload files).
    Select all the unzipped files. Commit changes.
 4. Settings > Pages > Source: Deploy from a branch > main, / (root) > Save.
 5. Wait up to 10 minutes. Your address: https://YOURNAME.github.io/ledger/
 On an iPhone: tap the zip in the Files app to unzip, then select the files
 in step 3. Use Safari.

Option 2 - Netlify Drop (quickest from a computer)
 1. Unzip into one folder. Go to app.netlify.com/drop and drag the folder in.
 2. Create a free account and CLAIM the site right away, or it is deleted.
 3. If it asks for a password, that is Netlify's temporary protection; claim
    the site and check its access settings.

The address is public, but it serves only the empty app. Your entries are
stored on your phone and are never uploaded.

B. INSTALL ON YOUR IPHONE
 1. Open your address in Safari.
 2. Tap the Share button (it may be under the ... menu).
 3. Tap "Add to Home Screen". If shown, leave "Open as Web App" on. Tap Add.
 4. Open Payday Ledger from the Home Screen icon.
 IMPORTANT: install first, THEN enter data. The Home Screen app and the Safari
 tab can keep separate data.

C. FIRST RUN
 1. Finish setup: job, rate, first day of a pay period, days until payday,
    spendable balance, estimated deduction percent.
 2. Budget: tap each category to set a monthly amount.
 3. Savings: set targets and per-paycheck amounts.
 4. Menu > Bills: add your bills.
 5. Optional: Menu > Settings > Set a passcode.

D. GETTING BACK TO YOUR DATA
 Open the Home Screen icon. It works offline. There is no login and no cloud
 copy: deleting the icon or clearing website data, or losing the phone, loses
 the data unless you have a backup.

E. BACKUP AND RESTORE
 Menu > Settings > Back up all data > Save to Files > iCloud Drive.
 Do it every payday. To restore (new phone too): install the app, then
 Settings > Restore backup and pick the file.
 "Export history (CSV)" opens in Numbers or Excel.
 Backup and CSV files are not encrypted.

F. COST
 No cost for the app. GitHub Pages is free for public repositories. Netlify has
 a free plan with usage limits. A custom domain would be an optional extra.

G. LIMITS
 - Bill alerts show when you open the app. For alerts while it is closed use
   Bills > Add to iPhone Calendar. Importing again after changes may duplicate
   events; delete the old ones.
 - Overtime is weekly, per job, on a week counted from your pay period start.
   Daily, holiday and double-time pay are not calculated.
 - Deductions are your own estimate, not a tax calculation.
 - US dollars only.

H. UPDATING THE APP FILES
 Upload the new files and change VERSION in sw.js (v1 > v2), then close and
 reopen the app twice. Keep the same address so your data stays.
