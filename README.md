Room History / Goals:
----

W1N22 - Attacked by Gemedet
E41S43 - Sieged by DryOx
E28S47 - Current Home

## TODO

- After doing spawns for the local room, we should do spawns for adjacent owned rooms as well if we can.
- Workers should spawn based on a combination of job demand and energy availability, insead of a fixed amount.
- Rooms should have different modes to configure tasks (i.e. high CPU/aggressive upgrading, low CPU/maintaining, fortifying)
- Distinguish claimed rooms from reserved rooms in the room prototype.
- Rooms should be hierarchical, with each graph forming a 'region', then tick by region instead of individual room.
- Update Scout.FindNearbyRandomRoom, extract inner implementation to a method.
- Create function of room name to map x/y, and use to implement adjacency check for rooms (or maybe just use findRoomLinearDistance?).
- Update FlatMapOverRoomsInClaimedArea et al to accept two mapper args, one for visible, and one for non-visible rooms.
  - Or maybe checkout RoomFacade from earlier?
- De-spaghetti the logistics/ledger systems
- Implement renewCreep for haulers
- Implement predictive replacements for Miners
- Merge MoveCreep into moveTo, create/save paths separately for long and short moves.
