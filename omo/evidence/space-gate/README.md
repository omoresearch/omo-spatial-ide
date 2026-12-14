Full local gate on 40b60bf78 (Linux, Node 24.22.3):
- tsc, build and check:ide: green.
- Unit tests: 685/689. The 4 failures fail the same way on Harry's omo/room-modules head ae855867b: beauty-lint colour literal, room-dressing (2), and w3-look 'room walls are light'.
- Python: 67/67 with a normal TMPDIR. The gate's long scratch TMPDIR makes the 80-column prompt test skip its own setup and return None (test_prompt_resize).
- Room server: 19 checks. floors-guard OK.
- Real app: ci-e2e 101 PASS, extra-three 9 PASS, two-app 23/23, onboarding 26/26, agent 19/19, share 29/29, auto-arrange 13/13, hq-floors-9 15/15.
- Hosted CI did not run on the source repo (Actions are paused there). The release build ran on the build mirror.
