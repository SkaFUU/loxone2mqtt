# Lessons

Troubles that programs like this one typically run into, collected from public bug reports, change logs and
the Loxone documentation, written down in our own words. Each one names the test that keeps it away.
The tests carry the number in their name; `test/lessons.test.ts` fails if a number has no test.

| No. | Problem | Cause | What we do |
|---|---|---|---|
| L01 | The Miniserver runs out of connections | Old websockets stay half open after a reconnect | Exactly one connection; the old one is cut hard before a new one starts |
| L02 | A connection attempt hangs forever, or a late one disturbs its successor | No time limit; callbacks of stale attempts | Time limit for every attempt; each attempt has a generation number and is discarded when outdated |
| L03 | An outage is noticed after minutes | TCP does not report a silent peer | Ask for a sign of life after 4 s of silence, reconnect after 12 s |
| L04 | After a long outage nobody comes back | Growing pauses without a limit, or a maximum number of tries | Pauses grow to 30 s at most; never give up |
| L05 | The bridge gets itself banned | Endless logins with a wrong password | Three tries, then one hour pause and a clear message; "try again" works at once |
| L06 | Endless login loop with e-mail code or forced password change | These answers are treated like a network error | Stop at once, explain, recommend an own user without e-mail code |
| L07 | Tokens stay valid on the Miniserver; daily logins | Token is never cancelled, reused or renewed | Reuse on reconnect, renew at half time, cancel at exit |
| L08 | Switching from Home Assistant silently does nothing | The broker refused the subscription, nobody looked at the answer | Check the answer for every topic, show it, retry every 30 s |
| L09 | Memory fills up, the Miniserver is flooded | Unlimited queues and message sizes | Queue limit, newest absolute value wins, message size limit |
| L10 | One odd message cuts the connection | A parser error reaches the connection code | Skip and log the message, keep the connection |
| L11 | Orphaned devices in Home Assistant | The program forgets what it published | The list of published topics is on disk before publishing; differences are cleaned up later |
| L12 | Settings vanish | Data folder not writable, noticed only on the first save | Write test at start and an understandable report |
| L13 | Old commands are executed after a restart | Commands published with "retain" | Retained commands are dropped |
| L14 | Passwords in the log | Commands and URLs are logged as they are | Central redaction of known secrets and typical patterns, control characters escaped |
| L15 | On/off values do not hold in Loxone | A digital UDP command only gives a pulse | On/off values are exported as analog commands with `key=\v` |
| L16 | "Address not found" although it is right | People paste `http://192.168.1.10/` | Addresses are cleaned up |
| L17 | `&` or umlauts in names break the import | Text is put into XML without escaping | One XML writer that escapes everything |
| L18 | Saving the settings deletes the password | An empty password field is saved as an empty password | Empty means "unchanged"; deleting is a separate choice |
| L19 | No status in Loxone after a network error | The UDP socket is not rebuilt after an error | A new socket after each error, then all values again |
| L20 | The second press of a button is swallowed | Repeated equal values are filtered | Pulses are never filtered or combined |
| L21 | Devices are missing after a broker restart | Messages are only sent once | After each reconnect and each start of Home Assistant everything is sent again |
| L22 | A damaged settings file prevents the start | Exception while reading | Fall back to the safety copy and check every field |
| L23 | Renaming breaks links and imported templates | Keys are made from names | Keys come from the UUID, the registry id or chance, never from a name |
| L24 | A block with visualisation password seems switchable | The refusal is ignored | Such blocks are only displayed, with an explanation |
| L25 | Devices look available although the Miniserver is off | Only the bridge reports its availability | Bridge and Miniserver both have to be online |
| L26 | The UI is empty without internet | Fonts or scripts from a CDN | Everything is in the image |
| L27 | Untranslated codes in the UI | Texts are added in one language only | A test compares both languages and all codes in the program |
| L28 | Devices come back as copies of themselves | Own entities are offered for the way back | Entities of the bridge are recognised by platform and unique id |
| L29 | Devices switch back and forth | A status is answered with a command | Expected answers are remembered for each value; an echo causes nothing |
| L30 | Lights go on after a restart | First values are taken for commands | First values after a connection are only a starting point; the state of the real device applies |
| L31 | A second export overwrites the first | Fixed file names | Every file has a unique name |
| L32 | An unknown block crashes the program | Assumptions about the structure file | Unknown types are displayed and logged once |
| L33 | Stopping takes too long and is killed | Waiting for peers that no longer answer | Every goodbye has a time limit |
| L34 | A request never ends | HTTP and websocket calls without time limit | Every request has a time limit |
| L35 | After changing the discovery prefix devices exist twice | Old topics are forgotten | The list on disk contains full topics, the old ones are removed |
| L36 | "Select all" opens a gate; a blind is treated as a gate | Trusting the block type alone | Block type, device class, animation and name together decide; in doubt it is sensitive |
| L37 | The Miniserver switches devices while it boots | Virtual outputs are sent at program start | Commands are ignored while the Miniserver is away and shortly after its return |