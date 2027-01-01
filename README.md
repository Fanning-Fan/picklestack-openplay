# PickleStack — Continuous Open Play & Reclub Queue PWA

**Live App:** https://fanning-fan.github.io/picklestack-openplay/

PickleStack is a lightweight, offline-capable Progressive Web App (PWA) built for hosting **Pickleball Open Play** sessions with friends. Import your RSVP list from **Reclub**, check players in as they arrive, and let **Continuous Auto-Stack** run your court rotation automatically all session long.

---

## Complete Menu & System Guide

### 1. 🔄 Continuous Auto-Stack (No Repeated Button Pressing!)

- **`🔄 Auto-Stack: ON` (Enabled by Default):**
  - You **never** need to press "Auto-Stack" over and over.
  - Whenever players check in, return from a finished game, or take a water break, PickleStack **automatically builds and refills upcoming 4-player stacks** in the background.
- **1-Tap Placement onto Free Courts:**
  - When finishing a game (`🏁 Finish Game`), you get two choices:
    1. **`Save & Free Court`:** Saves the win/loss, auto-fills upcoming stacks with returning players, and leaves the court free so you can tap **`▶ Place Stack #1 on Court X`** on whichever free court you choose.
    2. **`▶ Save & Start Next`:** Saves the result, auto-fills the queue, and immediately places the next ready 4-player stack onto that court in one tap!
  - Every ready Stack Pod also shows **`▶ Place on Court 1` / `▶ Place on Court 2`** buttons whenever multiple courts are free.
- **Smooth Late-Arrival Fairness (Never Breaks Mid-Session):**
  - If a friend arrives 45 minutes late when everyone else has already played 3 games (`3g`) and you tap **`✓ Check In`**, PickleStack gives them a **floor-matched welcome priority**:
    - They slot straight into the **very next forming stack** so they don't wait at the back of the line, **and**
    - After playing that first game, their rotation count syncs with the rest of the group so they don't hog the court for 4 straight games!
  - Already-full `Next Up` pods standing by the court stay locked so players about to step on court aren't suddenly reshuffled.
- **Want Manual Self-Stacking Instead?**
  - Tap **`🔄 Auto-Stack: ON`** once to switch to **`✋ Auto-Stack: OFF (Manual)`** anytime if you prefer players walking up to a tablet to tap specific empty slots themselves.

---

### 2. 🎯 All 5 Open Play Stacking Modes

Switch modes anytime from the **Mode** dropdown at the top of *Play & Stack*:

1. **🔄 Social Mixer (4-Off • Fresh Partners)** *(Default)*
   - All 4 players rotate off after a game.
   - Prioritizes **equal court time** (fewest games + longest wait first) and tracks partnership history so you constantly rotate with **fresh partners and opponents** all night.
2. **🏆 Winners Stay & Split (Max 2 Streak)**
   - The 2 winners stay on court and **split onto opposite teams** while 2 waiting players from the queue join them.
   - **Built-in Fair Play Rule:** Capped at **2 consecutive games on court**! Once a player plays 2 straight games, they rotate back into the queue so everyone enjoys plenty of court time.
3. **⚔️ Winners vs. Challengers Queue (4-Off)**
   - All 4 leave the court so waiting players rotate in fast, **but** recent Winners are grouped together into competitive pods and recent Challengers are grouped together (like physical Winner/Challenger paddle racks).
4. **⚖️ Balanced Teams (Even Win-Rate Pods)**
   - All 4 rotate off. Inside each 4-player stack, players are ranked `#1` to `#4` by live session Win % and paired **`#1 + #4` vs `#2 + #3`** so teams stay balanced and games stay close.
5. **👑 Up & Down River (Court 1 = Champ)**
   - Great for 2–4 courts! Winners flow upward toward **Court 1 (👑 Champ)** and split partners; Challengers flow toward lower courts.

---

### 3. 📥 Reclub Import & ⏳ Court Arrival Check-In

Tap **📥 Import from Reclub** to load your roster without typing names one by one:
- **📷 Screenshot:** Upload 1 or multiple screenshots of your Reclub **Confirmed** list (or press `Ctrl+V` on PC). AI Vision (plus an offline **Tesseract OCR** fallback) extracts player names while ignoring avatars, `@handles`, `DUPR` numbers, `Paid` tags, and `Waitlist` sections.
- **📋 Paste List / 🔗 Reclub Link:** Paste a copied Messenger/Reclub numbered roll-call or a public `reclub.co/m/...` link.
- **⏳ Expected / Not Here Yet:** Import players as *Expected* before Open Play starts. As each friend walks onto the court, tap **`✓ Check In [Name]`** once—they immediately flow into the live Continuous Auto-Stack rotation!

---

### 4. 🔄 Swapping Players, Water Breaks & Standings

- **Tap-to-Swap:** Want to adjust a matchup inside Upcoming Stacks? Tap any stacked player once, then tap any other player to **swap their spots** instantly!
- **☕ Take Rest Break:** Tap a stacked player → **`☕ Take Rest Break`** (or toggle `🟢 Checked In` → `☕ Resting` in **Standings**). Continuous Auto-Stack immediately fills their spot with the next waiting player until you toggle them back to `🟢 Checked In`!
- **🎲 Reshuffle Queue:** Re-mixes partnerships across upcoming waiting stacks with 1 tap.
- **↺ Reset & Remove Players:** Tap **`↺ Reset`** at the top right (or **`Clear All`** in *Standings*) and choose **`🗑️ Reset & Remove All Players`** to wipe every placed/imported player, court, and stack cleanly (or choose *Keep Players* to reset scores only). To remove just one person, tap **`✕`** on their Expected chip or Standings row, or tap them in a Stack/Bench and hit **`🗑️ Remove Player`**.
- **🏆 Standings & 📘 Guide Tools:** View live W-L standings, copy session recaps for Messenger/Reclub, run a **12-minute Round Timer + Court Horn**, pick **"1 or 2" First Server**, or save the built-in guide as a PDF.
