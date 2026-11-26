import AppKit
let output = CommandLine.arguments[1]
func color(_ hex: Int) -> NSColor { NSColor(srgbRed: CGFloat((hex >> 16) & 255)/255, green: CGFloat((hex >> 8) & 255)/255, blue: CGFloat(hex & 255)/255, alpha: 1) }
func path(_ points: [(CGFloat, CGFloat)], _ fill: Int?, _ stroke: Int? = nil, _ width: CGFloat = 1, close: Bool = false) {
 let p = NSBezierPath(); p.move(to: NSPoint(x:points[0].0,y:points[0].1)); for q in points.dropFirst() { p.line(to:NSPoint(x:q.0,y:q.1)) }; if close {p.close()}; p.lineWidth=width; p.lineCapStyle = .round; p.lineJoinStyle = .round
 if let f=fill {color(f).setFill();p.fill()}; if let s=stroke {color(s).setStroke();p.stroke()}
}
for size in [180,192,512] {
 let rep = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:size,pixelsHigh:size,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
 NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current=NSGraphicsContext(bitmapImageRep:rep)
 let transform=NSAffineTransform();transform.scaleX(by:CGFloat(size)/512,yBy:CGFloat(size)/512);transform.translateX(by:0,yBy:512);transform.scaleX(by:1,yBy:-1);transform.concat()
 color(0x0b1826).setFill();NSBezierPath(roundedRect:NSRect(x:0,y:0,width:512,height:512),xRadius:112,yRadius:112).fill()
 path([(148,154),(270,154)],nil,0xf5d4b5,18)
 let frame=NSBezierPath();frame.move(to:NSPoint(x:130,y:176));frame.line(to:NSPoint(x:130,y:334));frame.curve(to:NSPoint(x:160,y:364),controlPoint1:NSPoint(x:130,y:354),controlPoint2:NSPoint(x:140,y:364));frame.line(to:NSPoint(x:318,y:364));frame.curve(to:NSPoint(x:348,y:334),controlPoint1:NSPoint(x:338,y:364),controlPoint2:NSPoint(x:348,y:354));frame.line(to:NSPoint(x:348,y:260));frame.lineWidth=18;frame.lineCapStyle = .round;color(0xf5d4b5).setStroke();frame.stroke()
 path([(195,310),(213,249),(331,131),(349,122),(367,131),(376,149),(367,167),(249,285)],0xbb8460,close:true)
 path([(213,249),(249,285)],nil,0xf5d4b5,12)
 path([(195,310),(227,301)],nil,0xf5d4b5,12)
 path([(359,217),(369,241),(394,251),(369,261),(359,286),(349,261),(325,251),(349,241)],0xe2ad85,close:true)
 path([(171,102),(177,117),(193,123),(177,129),(171,145),(165,129),(150,123),(165,117)],0xe2ad85,close:true)
 NSGraphicsContext.restoreGraphicsState()
 let name=size==180 ? "retouch-apple-touch-icon.png" : "retouch-icon-\(size).png"
 try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:output).appendingPathComponent(name))
}
