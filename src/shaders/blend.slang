import sk.gpu;
import sk.blend;
import sk.gpu.fullscreen;
import layering;

struct LayerBlend
{
    Texture2D<float4> src;
    Texture2D<float4> dst;
    // The alpha of the layers below, which a clipped layer is clipped to.
    Texture2D<float4> mask;
    ConstantBuffer<Blending> blending;
};

ParameterBlock<LayerBlend> layers;

struct Result
{
    float4 color : SV_Target0;
    float4 alpha : SV_Target1;
};

[SkShader("vertex")]
FullscreenVarying cover(uint id : SV_VertexID)
{
    return fullscreenVertex(id);
}

// Wire order follows BLEND_MODES; operands are straight, sRGB-encoded channels.
float3 mixed(float3 b, float3 s, uint mode)
{
    switch (mode)
    {
    case 1u: return Blend.Multiply.apply(b, s);
    case 2u: return Blend.Screen.apply(b, s);
    case 3u: return Blend.Overlay.apply(b, s);
    case 4u: return Blend.Darken.apply(b, s);
    case 5u: return Blend.Lighten.apply(b, s);
    case 6u: return saturate(b + s);
    case 7u: return Blend.ColorDodge.apply(b, s);
    case 8u: return Blend.ColorBurn.apply(b, s);
    case 9u: return Blend.SoftLight.apply(b, s);
    case 10u: return Blend.Difference.apply(b, s);
    case 11u: return Blend.Hue.apply(b, s);
    case 12u: return Blend.Saturation.apply(b, s);
    case 13u: return Blend.Color.apply(b, s);
    case 14u: return Blend.Luminosity.apply(b, s);
    default: return s;
    }
}

[SkShader("fragment")]
Result fs(float4 pos : SV_Position)
{
    int3 xy = int3(int2(pos.xy), 0);
    float clipped = layers.blending.clipping != 0u ? layers.mask.Load(xy).r : 1.0;
    float4 source = layers.src.Load(xy) * layers.blending.opacity * clipped;
    float4 base = layers.dst.Load(xy);
    float ca = source.a;
    float ba = base.a;
    float3 b = clamp(base.rgb / max(ba, 0.00001), 0.0, 1.0);
    float3 s = clamp(source.rgb / max(ca, 0.00001), 0.0, 1.0);
    float3 rgb = base.rgb * (1.0 - ca) + source.rgb * (1.0 - ba) + mixed(b, s, layers.blending.mode) * ca * ba;
    Result o;
    o.color = float4(rgb, ca + ba * (1.0 - ca));
    float alpha = layers.blending.clipping != 0u ? layers.mask.Load(xy).r : ca;
    o.alpha = float4(alpha, alpha, alpha, alpha);
    return o;
}
