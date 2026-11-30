// Three authored stops per surface: shade, local color and sunlit highlights.
// Landmarks and vegetation have independent drawings in the pixel atlas.
export const landscapes = {
  forest: {
    grass:["#56825a","#729762","#93ad6f"], meadow:["#688e5c","#87a467","#a4b277"],
    path:["#a68e68","#c6a878","#ddbc8c"], water:["#396d74","#438580","#65a593"],
    shore:["#476b53","#7c7954","#a0a16d","#91b79b","#bcd3b1"],
    marks:["#537855","#9cb577","#d1bb7e"], ripple:["#629c90","#8ab9a2"],
  },
  bamboo: {
    grass:["#66876c","#8ca37a","#afbc87"], meadow:["#789879","#a0b78b","#bec899"],
    path:["#aa9872","#caba8c","#dfcca1"],water:["#4a8588","#69a7a0","#87b9a9"],
    shore:["#567b6d","#8b9274","#b0b187","#9ebfa8","#d2dfbc"],
    marks:["#658b70","#b6c698","#e5d8ad"],ripple:["#90bdae","#c0d8bb"],
  },
  marsh: {
    grass:["#687b57","#8b9863","#adad71"],meadow:["#7d8957","#a4a66c","#baba82"],
    path:["#857c5c","#a69970","#bcac7d"],water:["#4b746b","#6b8b73","#869c76"],
    shore:["#5c7155","#78785b","#989671","#a6ae89","#c1c8a1"],
    marks:["#6d8057","#aebb80","#dcccc0"],ripple:["#93aa89","#bac6a1"],
  },
  coast: {
    grass:["#b7ad79","#d9c592","#e8d7a1"],meadow:["#a5ae79","#c2be86","#d5ce96"],
    path:["#cdb280","#e4ca99","#eed9ab"],sand:["#d1bd94","#e8d6ac","#f3e4bd"],
    water:["#29898e","#4ba9a3","#7bc1b4"],
    shore:["#899d7e","#b6ae83","#d5c399","#a6d2bd","#eef1d5"],
    marks:["#b7ae83","#eedeb4","#e6bdb0"],ripple:["#78c9ba","#d3ebd4"],
  },
  highland: {
    grass:["#758b7f","#93a28d","#aeb5a0"],meadow:["#829b7d","#9caf88","#b7bf97"],
    path:["#8e8c79","#aea993","#c8c1a5"],water:["#4b737f","#64939b","#88a9aa"],
    stone:["#73857d","#94a297","#b1b8a7"],
    shore:["#667d72","#818a7c","#a0a894","#9fbab0","#cbd5c1"],
    marks:["#788d7e","#bcc4a9","#c5ae9b"],ripple:["#8fb0b0","#bccfc4"],
  },
  snow: {
    grass:["#a7bfc3","#c8d9d6","#e2e9df"],meadow:["#b0c7c8","#d0dfd9","#e9ece0"],
    path:["#9aaab0","#b5c2c3","#c9d2cf"],sand:["#bfcbca","#d7dfd5","#e9eadb"],
    stone:["#879ca2","#a9babc","#c2ceca"],water:["#55899b","#74a5b0","#a1c4c6"],
    shore:["#80989e","#9ba8a7","#b8c5be","#bbd1d0","#ecf0df"],
    marks:["#99b2b9","#e6e9de","#f6f3e4"],ripple:["#a2c6ca","#d5e4dc"],
  },
  volcanic: {
    grass:["#584e50","#72615e","#897167"],meadow:["#675853","#806a5f","#987b66"],
    path:["#836950","#a18365","#b99774"],stone:["#534e51","#6a6260","#81726c"],
    water:["#a2533d","#c57746","#e5a05a"],sand:["#887362","#a78a70","#bca385"],
    shore:["#534847","#79584d","#986a54","#da9663","#f5c578"],
    marks:["#504c4e","#ba7953","#f9b45e"],ripple:["#f0ae68","#ffda8a"],
  },
  ruin: {
    grass:["#758c78","#92a58c","#a9b49b"],meadow:["#7c9478","#9aab88","#afba97"],
    path:["#8f967e","#acaf94","#c0c0a4"],stone:["#6e8780","#8c9f96","#aab7a7"],
    water:["#416f76","#5b8b89","#7ea7a0"],wall:["#425b5c","#61766d","#859080"],
    shore:["#526c62","#778773","#92a18b","#94b4a2","#c2cfb5"],
    marks:["#6e8574","#b5bea0","#d1c797"],ripple:["#88ada1","#b6cdc0"],
  },
};
