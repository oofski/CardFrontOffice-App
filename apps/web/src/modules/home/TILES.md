# Home tiles: how to add the rest

Home is a board of small tiles. Each tile is one component in `tiles/` that
fetches its own data, and one entry in `HOME_TILES` (`tiles/index.ts`):

```ts
{
  key: 'sold-today',            // stable; the e2e spec finds tiles by data-tile
  boards: ['office'],           // 'office' and/or 'floor' (packers get the floor)
  span: 4,                      // 4, 6 or 12 columns on a wide screen; phones get 12
  shows: (ws) => can(ws, 'sales.orders') && holds(ws, 'orders.view'),
  Tile: SoldTodayTile
}
```

`shows` must ask exactly what the tile's API route asks (the plan's feature
and the permission), so nobody ever sees a tile that answers 403. Wrap the tile
in `TileFrame` (`tiles/Frame.tsx`) and use `TileStatus` for loading and errors.
Money arrives as integer cents and is shown with `formatCents`; "today" is the
workspace's business day (`businessToday(ws.org.timeZone)`), never the device's.

The strip's pills work the same way (`HOME_PILLS` in `Strip.tsx`), and so do
the morning brief's sections (`BRIEF_SECTIONS` in `Brief.tsx`). A pill or a
section renders nothing when it has nothing to say.

## Built now (their data exists)

| Tile | Board | Data |
| --- | --- | --- |
| Reminders (inbox) | office | `GET /home/reminders` (home.reminders + home.inbox) |
| Your list | both | `GET /home/todos`, `GET /home/recurring` |
| Send a reminder | both, for people without the inbox | `POST /home/reminders` |
| In the office | office, Owner role only | `GET /history/activity` (history.whoDidWhat) |
| Recent activity | office | `GET /history?limit=6` (history.view) |
| Notes | both | `GET /notes` (notes.view) |
| Team | office | `GET /members` (members.view) |

Pills: reminders waiting, jobs due. Brief sections: Waiting for you, On your
list, Yesterday in the workspace.

## RM tiles still to add, and what each needs

Office board (RM's owner board):

| RM tile | Module | Data it needs |
| --- | --- | --- |
| Sold today | sales | Sales booked today (business date), in cents; the label says whether it counts orders or invoices. |
| Received today | sales / finance | Customer payments received today, in cents. |
| Owed to suppliers | purchasing | Total of unpaid supplier bills, in cents (costs.view). |
| Stock on hand | inventory | Stock value at cost, in cents (costs.view). |
| Orders: what is moving, in and out | purchasing + shipping | Open purchase orders on their way (supplier, units, tracking state) and orders waiting to ship (buyer handle, units). |
| Live-show P&L ("Whatnot" card) | streaming + finance | Recent shows' sales, platform fees, cost of goods and profit, in cents. |
| Employees today | people | Who is on today's rota and who is clocked in, with times. |
| Shows | streaming | Tonight's and upcoming shows with host and start time. |
| Inventory | inventory | Product count, incoming count, value sitting 3+ days without a sale (and its share of stock), products low, supplies low, below zero. |
| Money | finance | This month's P&L so far and cash position, in cents. |
| Quick actions | several | Buttons to new purchase order, new sales order, change the spread (pricing), tonight's floor, upload packing slips, sales history, run payroll; each shown only with its module and permission. |

Strip pills (RM's home strip):

| RM pill | Module | Data it needs |
| --- | --- | --- |
| Clock in / out | people (time clock) | The person's open clock entry and today's hours; one press clocks in or out. |
| Go live | streaming | Whether the person is live now; one press starts or ends the show (streaming.manage). |
| Ready to pack | shipping | Count of orders marked ready to pack; opens the pack list (owner, phones). |

Floor board (RM's staff board, for packers):

| RM tile | Module | Data it needs |
| --- | --- | --- |
| Time clock | people | As the clock pill, drawn large. |
| To sort | inventory | Sorting batches assigned to the person: cards sorted of total. |
| This pay period | people | The person's hours this pay period, from the time clock. |
| Your shifts | people (schedule) | The person's published shifts by month. |

Show night (feature `home.showNight`, every plan including Break Desk): tonight's
show and what still needs packing for it, from streaming and shipping.

Morning brief sections (RM's brief, owner only):

| RM section | Module | Data it needs |
| --- | --- | --- |
| Coming in | purchasing | Open purchase orders and logged shipments on their way: supplier, value in cents, lines, tracking state. |
| Sitting 3+ days, no sale | inventory | Products in stock with no sale for three days or more, with value in cents. |
| Working today | people | Today's rota and clock state, flagging unpublished shifts and anybody still clocked in from an earlier day. |
| Sales report (after the brief) | sales | Yesterday's sales summary, shown once a day after the brief and closed per day. Store its closed day in `home_brief_seen` with `kind = 'sales_report'`. |

Left out for good: RM's "Check for updates" quick action (desktop installer only).
