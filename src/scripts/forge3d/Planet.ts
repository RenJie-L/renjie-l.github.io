import * as T from 'three';

// UV and occlusion are baked in Blender. The top range of the vertex palette
// is reserved for tungsten windows, work lights, obstruction lights and coils.
export function finishSteel(mat: T.MeshStandardMaterial) {
  if (!mat.map) return;
  mat.map.anisotropy = 4;
  mat.bumpMap = mat.map;
  mat.bumpScale = 0.35;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying float upFace;\n' +
      shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        '#include <beginnormal_vertex>\n upFace = normal.y;',
      );
    shader.fragmentShader =
      'varying float upFace;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
          float lamp = step(.91, max(vColor.r, vColor.b));
          float drift = texture2D(map, vMapUv * .17 + .23).g;
          float dust = smoothstep(.4, .79, .53 * drift + .47 * sampledDiffuseColor.g);
          float frost = smoothstep(.56, 1., upFace) * dust * (1. - lamp);
          float lit = smoothstep(.022, .16, vColor.g);
          diffuseColor.rgb = mix(diffuseColor.rgb * 1.45, vec3(.54,.7,.83), frost * lit * .84);
          vec3 workLight = vColor.rgb * vColor.rgb;
          if (vColor.r < .05 && vColor.b > .95) workLight = vec3(.004,.082,.64);
          totalEmissiveRadiance += lamp * workLight * 4.6;
        `,
      );
  };
}
