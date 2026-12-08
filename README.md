Room History / Goals:
----

W1N22 - Attacked by Gemedet
E41S43 - Sieged by DryOx
E28S47 - Current Home

## TODO

- Create RouteCallback for map-level pathfinding to weigh owned/neutral rooms higher than hostile ones, and configure CostCallback to use it.
- Update CostCallback to accept option list of allowed rooms, from RouteCallback.
- After doing spawns for the local room, we should do spawns for adjacent owned rooms as well if we can.
- De-spaghetti the logistics/ledger systems
- Workers should spawn based on a combination of job demand (via logi/ledger) and energy accessibility (via miners), insead of a fixed amount.
- Rooms should have different modes to configure tasks (i.e. high CPU/upgrading, low CPU/maintaining, fortifying, claiming, reserving)
- Distinguish claimed rooms from reserved rooms in the room prototype.
- Rooms should be hierarchical (parent property), with each graph forming a 'region', then tick by region instead of individual room.
- Would be nice if SelectNextTask could be some kind of tick-spanned generator, so we can select a new task after 'resuming' in the middle of the function.
- Update Scout.FindNearbyRandomRoom, extract inner implementation to a method.
- Create function of room name to map x/y, and use to implement adjacency check for rooms (or maybe just use findRoomLinearDistance?).
- Update FlatMapOverRoomsInClaimedArea et al to accept two mapper args, one for visible, and one for non-visible rooms.
  - Or maybe checkout RoomFacade from earlier?
- Implement renewCreep for haulers
- Implement predictive replacements for Miners
- Merge MoveCreep into moveTo, create/save paths separately for long and short moves.
- Create a separate costmatrix for haulers/anyone supplying spawns/extensions
  - based on structure matrix
  - lift the value of all walkable spaces by 2
  - and set all spaces adjacent to spawns/extensions to 1

## Handy Links

[Creep Calculator for MMO](https://codepen.io/o4kapuk/full/ZKeorE)
