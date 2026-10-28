// Synthetic only. A starts at 60 on a 100 invoice; X is a separate empty 100 invoice.
const row = (ref, amount, extra={}) => ({ref,amount,...extra});
module.exports = [
  {name:'rejected replacement then excessive new payment',rows:[row('A',120),row('B',80)],failed:[0,1],payments:{A:60},paid:60},
  {name:'rejected replacement then exact remaining balance',rows:[row('A',120),row('B',40)],failed:[0],payments:{A:60,B:40},paid:100},
  {name:'valid decreased replacement then new payment',rows:[row('A',50),row('B',50)],failed:[],payments:{A:50,B:50},paid:100},
  {name:'repeated rejected reference cannot release twice',rows:[row('A',120),row('A',120),row('B',80)],failed:[0,1,2],payments:{A:60},paid:60},
  {name:'repeated accepted existing reference replaces once',rows:[row('A',50),row('A',50),row('B',50)],failed:[],payments:{A:50,B:50},paid:100},
  {name:'repeated new reference replaces its accepted batch contribution',rows:[row('B',20),row('B',30),row('C',10)],failed:[],payments:{A:60,B:30,C:10},paid:100},
  {name:'rejected reference followed by valid replacements',rows:[row('A',120),row('A',50),row('A',50),row('B',50)],failed:[0],payments:{A:50,B:50},paid:100},
  {name:'write failure rolls back released capacity',rows:[row('A',50,{fault:true}),row('B',50),row('C',40)],failed:[0,1],payments:{A:60,C:40},paid:100},
  {name:'write failure rolls back new transaction tracking',rows:[row('B',20,{fault:true}),row('B',30),row('C',20),row('D',10)],failed:[0,2],payments:{A:60,B:30,D:10},paid:100},
  {name:'unrelated valid invoice retains partial success',rows:[row('A',120),row('B',80),row('X',30,{invoice:'other'})],failed:[0,1],payments:{A:60},paid:60,otherPaid:30},
  {name:'rejected move releases neither source nor destination capacity',rows:[row('A',60),row('A',120,{invoice:'other'}),row('B',80)],failed:[1,2],payments:{A:60},paid:60},
  {name:'existing one-cent tolerance remains allowed',rows:[row('B',40.01)],failed:[],payments:{A:60,B:40.01},paid:100.01},
  {name:'amount above existing tolerance remains rejected',rows:[row('B',40.02)],failed:[0],payments:{A:60},paid:60},
];
