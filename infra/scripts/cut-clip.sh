#!/bin/sh
# Cuts the README hero clip from a recording made by infra/scripts/record-clip.mjs.
#
#   sh infra/scripts/cut-clip.sh <session.webm> <out-dir> <start> <edits-start> <edits-end> [label]
#
#   start        second of the recording where the clip opens (the map drawn, nothing changed yet)
#   edits-start  second where the zoomed, sped-up part begins (just before the first write)
#   edits-end    second where it ends (a few seconds after the last write, pulses fading)
#   label        caption on the zoomed part (default "real agent session")
#
# Output: <out-dir>/demo-real.mp4 (H.264, 1280x720, no audio) and <out-dir>/demo-real.gif (960 px,
# palette-optimized). The timeline:
#   2.0 s  the whole map at real speed
#   ~9 s   the edits, zoomed on the right half of the map (where the touched files and the
#          "Changed:" chips are) and sped up SPEED times
#   1.2 s  the whole map again, at 2x
#   2.2 s  end card over the last frame
# Needs ffmpeg with drawtext (Homebrew's has it) and the macOS system fonts below.
set -eu
IN=$1; OUT=$2; START=$3; ES=$4; EE=$5; LABEL=${6:-real agent session}
FFMPEG=${FFMPEG:-ffmpeg}
SPEED=${SPEED:-2.8}
CROP=${CROP:-760:428:520:292}
FONT=${FONT:-/System/Library/Fonts/SFNS.ttf}
MONO=${MONO:-/System/Library/Fonts/SFNSMono.ttf}
mkdir -p "$OUT"
A_END=$(echo "$START + 2" | bc)
C_END=$(echo "$EE + 2.4" | bc)
D_END=$(echo "$C_END + 2.2" | bc)
"$FFMPEG" -loglevel error -y -i "$IN" -filter_complex "
[0:v]trim=$START:$A_END,setpts=PTS-STARTPTS,fps=25,setsar=1[a];
[0:v]trim=$ES:$EE,setpts=(PTS-STARTPTS)/$SPEED,fps=25,crop=$CROP,scale=1280:720:flags=lanczos,
  drawtext=fontfile=$FONT:text='$LABEL · ${SPEED}x':x=36:y=36:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.75:boxborderw=12,setsar=1[b];
[0:v]trim=$EE:$C_END,setpts=(PTS-STARTPTS)/2,fps=25,setsar=1[c];
[0:v]trim=$C_END:$D_END,setpts=PTS-STARTPTS,fps=25,
  drawbox=x=0:y=0:w=iw:h=ih:color=black@0.78:t=fill,
  drawtext=fontfile=$FONT:text='Watch your AI agent work':x=(w-text_w)/2:y=230:fontsize=58:fontcolor=white,
  drawtext=fontfile=$FONT:text='on a live map of your codebase':x=(w-text_w)/2:y=305:fontsize=58:fontcolor=white,
  drawtext=fontfile=$MONO:text='npx -y vibe-atlas open .':x=(w-text_w)/2:y=430:fontsize=40:fontcolor=0x5ee0f0,setsar=1[d];
[a][b][c][d]concat=n=4:v=1:a=0,format=yuv420p[v]" \
  -map "[v]" -an -c:v libx264 -preset slow -crf 26 -movflags +faststart "$OUT/demo-real.mp4"
"$FFMPEG" -loglevel error -y -i "$OUT/demo-real.mp4" -vf \
  "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" \
  "$OUT/demo-real.gif"
ls -l "$OUT/demo-real.mp4" "$OUT/demo-real.gif"
